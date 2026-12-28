// Lights Out: Market insight (M2). Real 2027 points from approved results, compare, and the value map.
// The points follow migration 042: Race top 8 = 25..4, Sprint = 8..1, pole +5 and fastest lap +2 (drivers, Race only),
// a team = the finishing points of its drivers. This is for display; the database still does all the scoring.
(function () {
  "use strict";
  var SCALE = { race: [25, 18, 15, 12, 10, 8, 6, 4], sprint: [8, 7, 6, 5, 4, 3, 2, 1] };

  // events [{id,round,name}], sessions [{id,event_id,session_type}], results [{session_id,data}], drivers [{id,code,team_name}]
  function compute(events, sessions, results, drivers) {
    var data = {}, poles = {}, out = { count: 0, races: 0, latest: "", polePending: [], drivers: {}, constructors: {} };
    results.forEach(function (r) { data[r.session_id] = r.data; });
    sessions.forEach(function (s) {
      if (s.session_type === "qualifying" && data[s.id]) { poles[s.event_id] = (data[s.id].q3_order || [])[0]; }
    });
    drivers.forEach(function (d) {
      out.drivers[d.code] = { points: 0, rows: [], wins: 0, podiums: 0, top8: 0, poles: 0, retired: 0, weekends: {} };
      out.constructors[d.team_name] = { points: 0, rows: [], weekends: {} };
    });
    events.slice().sort(function (a, b) { return a.round - b.round; }).forEach(function (e) {
      ["sprint", "race"].forEach(function (type) {
        var s = sessions.filter(function (x) { return x.event_id === e.id && x.session_type === type; })[0];
        if (!s || !data[s.id]) { return; }
        out.count += 1;
        if (type === "race") { out.races += 1; }
        var label = e.name.replace(" Grand Prix", " GP") + (type === "sprint" ? " Sprint" : "");
        var top = data[s.id].top8 || [];
        out.latest = label;
        if (type === "race" && !poles[e.id]) { out.polePending.push(label); }
        var team = {};
        drivers.forEach(function (d) {
          var at = top.indexOf(d.id);
          var finish = at === -1 || at > 7 ? 0 : SCALE[type][at];
          var fl = type === "race" && data[s.id].fastest_lap === d.id;
          var pole = type === "race" && poles[e.id] === d.id;
          var pts = finish + (fl ? 2 : 0) + (pole ? 5 : 0);
          var text = (finish ? "P" + (at + 1) : "not in top 8") + (pole ? ", pole" : "") + (fl ? ", fastest lap" : "");
          out.drivers[d.code].points += pts;
          out.drivers[d.code].rows.push([label, text + " \u00b7 " + pts + " pts"]);
          team[d.team_name] = (team[d.team_name] || 0) + finish;
          var mine = out.drivers[d.code];
          mine.weekends[e.round] = (mine.weekends[e.round] || 0) + pts;
          if (type === "race") {      // wins, podiums and the rest count Grands Prix only
            if (finish) { mine.top8 += 1; if (at < 3) { mine.podiums += 1; } if (at === 0) { mine.wins += 1; } }
            if (pole) { mine.poles += 1; }
            if ((data[s.id].dnf_drivers || []).indexOf(d.id) !== -1) { mine.retired += 1; }
          }
        });
        Object.keys(team).forEach(function (name) {
          out.constructors[name].points += team[name];
          var weekends = out.constructors[name].weekends;
          weekends[e.round] = (weekends[e.round] || 0) + team[name];
          out.constructors[name].rows.push([label, team[name] + " pts"]);
        });
      });
    });
    return out;
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) { n.className = cls; }
    if (text !== undefined) { n.textContent = text; }
    return n;
  }
  function svg(tag, attrs, text) {
    var n = document.createElementNS("http://www.w3.org/2000/svg", tag);
    Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (text !== undefined) { n.textContent = text; }
    return n;
  }
  var ctx = null;   // { assets, points(asset, year) -> number | null, has2027, money, color, open(id, node) }

  function byId(id) { return document.getElementById(id); }
  function find(id) { return ctx.assets.filter(function (a) { return a.asset_id === id; })[0]; }
  function label(a) { return a.kind === "driver" ? a.code + " " + a.name : a.name + " (team)"; }

  function fillSelect(sel, list, keep) {
    sel.textContent = "";
    list.forEach(function (a) { var o = el("option", "", label(a)); o.value = a.asset_id; sel.appendChild(o); });
    if (list.some(function (a) { return a.asset_id === keep; })) { sel.value = keep; }
  }
  function average(points, races) {
    return points === null || !races ? null : points / races;
  }

  // added under the radar: how current the 2027 figures are, and recent form
  function extra(a, b) {
    var section = byId("mk-map-out").parentNode;
    var host = byId("mk-more-out");
    if (!host) { host = el("div", ""); host.id = "mk-more-out"; section.appendChild(host); }
    host.textContent = "";
    var season = ctx.season ? ctx.season() : null;
    if (!a || !b || !season) { return; }
    var fresh = season.count ? "2027 figures include approved results through " + season.latest + "." : "No approved 2027 results yet.";
    if (season.polePending.length) { fresh += " Pole points still pending: " + season.polePending.join(", ") + "."; }
    host.appendChild(el("p", "mk-cmp-note", fresh));
    var table = el("table", "mk-cmp-more");
    function row(name, get, head) {
      var tr = el("tr", head ? "is-head" : "");
      tr.appendChild(el("th", "", name));
      [a, b].forEach(function (x) { var v = get(x); tr.appendChild(el("td", "", v === null || v === undefined ? "-" : String(v))); });
      table.appendChild(tr);
    }
    function now(key) { return function (x) { var d = ctx.detail(x); return d ? d[key] : null; }; }
    function last(key) { return function (x) { var d = ctx.past(x); return d ? d[key] : null; }; }
    function recent(x) {
      var d = ctx.detail(x);
      if (!d) { return null; }
      var rounds = Object.keys(d.weekends).map(Number).sort(function (m, n) { return m - n; }).slice(-3);
      return rounds.map(function (r) { return d.weekends[r]; }).join(" \u00b7 ");
    }
    row("Form", function (x) { return x.code || x.name; }, true);
    if (season.count) {
      row("Last 3 weekends, pts (oldest first)", recent);
      if (a.kind === "driver") {
        row("2027 GP wins", now("wins"));
        row("2027 GP podiums", now("podiums"));
        row("2027 GP top-8 finishes", now("top8"));
        row("2027 poles", now("poles"));
        row("2027 GP retirements", now("retired"));
      }
    }
    if (a.kind === "driver") {
      row("2026 wins", last("wins"));
      row("2026 podiums", last("podiums"));
    }
    if (table.children.length > 1) { host.appendChild(table); }
  }

  function compare() {
    var a = find(byId("mk-ca").value);
    var bSel = byId("mk-cb");
    var host = byId("mk-cmp-out");
    host.textContent = "";
    if (!a) { return; }
    var others = ctx.assets.filter(function (x) { return x.kind === a.kind && x !== a; });
    fillSelect(bSel, others, bSel.value);
    var b = find(bSel.value);
    if (!b) { extra(null, null); return; }
    extra(a, b);
    var table = el("table", "mk-cmp");
    function row(name, x, y, head, secondary) {
      var tr = el("tr", (head ? "is-head " : "") + (secondary ? "is-secondary" : ""));
      tr.appendChild(el(name ? "th" : "td", "", name));
      tr.appendChild(el("td", "", x));
      tr.appendChild(el("td", "", y));
      table.appendChild(tr);
    }
    function pts(asset, year) { var p = ctx.points(asset, year); return p === null ? "-" : String(p); }
    function per(asset, year) { var p = ctx.points(asset, year); return p === null ? "-" : (p / (asset.price_tenths / 10)).toFixed(1); }
    function avg(asset, year) {
      var value = average(ctx.points(asset, year), ctx.races(year));
      return value === null ? "-" : value.toFixed(1);
    }
    var short = function (x) { return x.code || x.name; };
    row("", short(a), short(b), true);
    row("Price", ctx.money(a.price_tenths), ctx.money(b.price_tenths));
    row("2027 fantasy points", pts(a, 2027), pts(b, 2027));
    row("2027 avg points / race", avg(a, 2027), avg(b, 2027));
    row("2026 F1 points", pts(a, 2026), pts(b, 2026));
    row("2026 avg points / race", avg(a, 2026), avg(b, 2026));
    row("2027 points per $M", per(a, 2027), per(b, 2027), false, true);
    row("2026 points per $M", per(a, 2026), per(b, 2026), false, true);
    host.appendChild(table);
    host.appendChild(el("p", "mk-cmp-note",
      "Per-race averages divide total season points, including sprint points, by completed Grand Prix races."));
  }

  function map() {
    var host = byId("mk-map-out");
    var year = Number(byId("mk-map-year").value);
    host.textContent = "";
    var a = find(byId("mk-ca").value);
    var b = find(byId("mk-cb").value);
    if (!a || !b) {
      host.appendChild(el("p", "placeholder", "Choose two assets in Compare to see their value profile."));
      return;
    }
    if (a.kind !== b.kind) {
      host.appendChild(el("p", "placeholder", "Choose two assets of the same type in Compare."));
      return;
    }
    var pointsA = ctx.points(a, year), pointsB = ctx.points(b, year);
    if (pointsA === null || pointsB === null) {
      host.appendChild(el("p", "placeholder", year === 2027 ? "No approved 2027 results for both selections yet." : "No 2026 figures for both selections."));
      return;
    }
    var avgA = average(pointsA, ctx.races(year)), avgB = average(pointsB, ctx.races(year));
    var valueA = pointsA / (a.price_tenths / 10), valueB = pointsB / (b.price_tenths / 10);
    var prices = [a.price_tenths, b.price_tenths];
    var values = [
      [pointsA, pointsB],
      [avgA, avgB],
      [valueA, valueB],
      [Math.min.apply(null, prices) / prices[0], Math.min.apply(null, prices) / prices[1]]
    ];
    var maxes = values.map(function (pair) { return Math.max(pair[0] || 0, pair[1] || 0); });
    var scaled = values.map(function (pair, i) {
      return maxes[i] ? [pair[0] / maxes[i], pair[1] / maxes[i]] : [0, 0];
    });
    function pointValue(axis, value, asset) {
      if (axis === 0) { return value + " pts"; }
      if (axis === 1) { return value === null ? "N/A" : value.toFixed(1) + " pts/race"; }
      if (axis === 2) { return value.toFixed(1) + " pts/$M"; }
      return ctx.money(asset.price_tenths);
    }
    function pointDescription(axis, asset, index) {
      var shortName = asset.code || asset.name;
      if (axis === 1 && values[axis][index] === null) {
        return shortName + ": N/A";
      }
      return shortName + ": " + pointValue(axis, values[axis][index], asset);
    }
    var center = { x: 150, y: 132 }, radius = 80;
    function point(axis, scale) {
      var angle = -Math.PI / 2 + axis * Math.PI / 2;
      return [center.x + Math.cos(angle) * radius * scale, center.y + Math.sin(angle) * radius * scale];
    }
    function coords(scale) {
      return [0, 1, 2, 3].map(function (i) { return point(i, scale).map(function (n) { return n.toFixed(1); }).join(","); }).join(" ");
    }
    var chart = svg("svg", { viewBox: "0 0 320 264", class: "mk-radar", role: "group",
      "aria-label": "Value map comparing " + a.name + " and " + b.name + " for " + year +
        ". Clockwise from top: points " + pointsA + " and " + pointsB +
        ", average points per race " + (avgA === null ? "unavailable" : avgA.toFixed(1)) + " and " +
        (avgB === null ? "unavailable" : avgB.toFixed(1)) + ", points per million " + valueA.toFixed(1) + " and " +
        valueB.toFixed(1) + ", price fit for " + ctx.money(a.price_tenths) + " and " + ctx.money(b.price_tenths) });
    [0.25, 0.5, 0.75, 1].forEach(function (scale) {
      chart.appendChild(svg("polygon", { points: coords(scale), class: "mk-radar-grid" }));
    });
    [0, 1, 2, 3].forEach(function (i) {
      var end = point(i, 1);
      chart.appendChild(svg("line", { x1: center.x, y1: center.y, x2: end[0], y2: end[1], class: "mk-radar-axis" }));
    });
    [
      [center.x, 20, "middle", "Points"],
      [239, center.y + 4, "start", "Avg / race"],
      [center.x, 258, "middle", "Points / $M"],
      [4, center.y + 4, "start", "Price fit"]
    ].forEach(function (item) {
      chart.appendChild(svg("text", { x: item[0], y: item[1], "text-anchor": item[2], class: "mk-radar-label" }, item[3]));
    });
    [[a, 0], [b, 1]].forEach(function (entry) {
      var asset = entry[0], index = entry[1];
      var seriesPoints = [0, 1, 2, 3].map(function (i) { return point(i, scaled[i][index]).map(function (n) { return n.toFixed(1); }).join(","); }).join(" ");
      var series = svg("polygon", { points: seriesPoints, class: "mk-radar-series mk-radar-series-" + index });
      series.style.setProperty("--team", ctx.color(asset.team));
      chart.appendChild(series);
      [0, 1, 2, 3].forEach(function (i) {
        var p = point(i, scaled[i][index]);
        var description = pointDescription(i, asset, index);
        var marker = svg("circle", { cx: p[0], cy: p[1], r: 3.5, class: "mk-radar-point mk-radar-point-" + index,
          fill: ctx.color(asset.team), tabindex: "0", role: "img", "aria-label": description });
        marker.appendChild(svg("title", {}, description));
        chart.appendChild(marker);
      });
    });
    host.appendChild(chart);
    var legend = el("div", "mk-radar-legend");
    [[a, 0], [b, 1]].forEach(function (entry) {
      var asset = entry[0], index = entry[1];
      var button = el("button", "mk-radar-key mk-radar-key-" + index, label(asset));
      button.type = "button";
      button.style.setProperty("--team", ctx.color(asset.team));
      button.addEventListener("click", function () { ctx.open(asset.asset_id, button); });
      legend.appendChild(button);
    });
    host.appendChild(legend);
    var scaleLegend = el("div", "mk-map-scale-legend");
    scaleLegend.setAttribute("aria-label", "Value Map scale legend");
    scaleLegend.appendChild(el("strong", "", "Rings:"));
    scaleLegend.appendChild(el("span", "", "center = 0"));
    scaleLegend.appendChild(el("span", "", "outer ring = pair best"));
    scaleLegend.appendChild(el("span", "mk-map-price-key", "Price fit: cheaper"));
    host.appendChild(scaleLegend);
  }

  function render(next) {
    ctx = next;
    var keep = byId("mk-ca").value;
    fillSelect(byId("mk-ca"), ctx.assets.slice().sort(function (a, b) {
      if (a.kind !== b.kind) { return a.kind === "driver" ? -1 : 1; }
      return b.price_tenths - a.price_tenths;
    }), keep);
    var year = byId("mk-map-year");
    if (!year.dataset.chosen) { year.value = ctx.has2027 ? "2027" : "2026"; }
    byId("mk-map-note").hidden = ctx.has2027;
    compare();
    map();
  }

  if (typeof document !== "undefined") {
    byId("mk-ca").addEventListener("change", compare);
    byId("mk-cb").addEventListener("change", compare);
    byId("mk-map-year").addEventListener("change", function () { this.dataset.chosen = "1"; map(); });
    byId("mk-ca").addEventListener("change", map);
    byId("mk-cb").addEventListener("change", map);
  }

  (typeof window !== "undefined" ? window : globalThis).LO_INSIGHT = { compute: compute, average: average, render: render };
})();
