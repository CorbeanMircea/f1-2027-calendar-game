// Lights Out: the Garage of the Driver Market (phase G1). Draws your saved team as a garage bay: the constructor's car as the centrepiece,
// the three drivers as a lineup, and a pit-wall strip with the budget gauge, the season points and the transfers.
// It only draws what market.js gives it (the saved team and numbers that come from the database); it does not decide anything.
// market.js calls LO_GARAGE.render(host, model) whenever the team or the numbers change and LO_GARAGE.enter() when the tab is opened.
(function () {
  "use strict";

  var SILHOUETTE =
    '<svg viewBox="0 0 100 125" aria-hidden="true" focusable="false">' +
    '<path class="sil-body" d="M6 125C6 100 26 91 50 91S94 100 94 125Z"/>' +
    '<path class="sil-helmet" d="M29 54C29 29 38 17 50 17S71 29 71 54C71 72 62 87 50 87S29 72 29 54Z"/>' +
    '<path class="sil-visor" d="M32 47H68V59C61 64 39 64 32 59Z"/>' +
    '<rect class="sil-stripe" x="46" y="17" width="8" height="20"/></svg>';

  var NS = "http://www.w3.org/2000/svg";
  var ENTER_AGAIN_MS = 20000;

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) { n.className = cls; }
    if (text !== undefined) { n.textContent = text; }
    return n;
  }

  function money(tenths) { return "$" + (tenths / 10).toFixed(1) + "M"; }

  function reducedMotion() {
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  function color(team) {
    return window.LO_CAR && window.LO_CAR.teamColor ? window.LO_CAR.teamColor(team) : "#7a7f87";
  }

  // ---------- state kept between renders ----------
  var root = null;
  var lastStructure = "";
  var lastPoints = null;       // what the ticker showed last, so it counts from there
  var lastEntered = 0;

  // ---------- pieces ----------

  function portrait(code) {
    var box = el("span", "gx-seat-photo");
    var all = window.LO_PORTRAITS || {};
    var photo = all[String(code || "").toLowerCase()] || null;
    function placeholder() { box.querySelectorAll("img").forEach(function (i) { i.remove(); }); box.insertAdjacentHTML("afterbegin", SILHOUETTE); }
    if (photo) {
      var img = document.createElement("img");
      img.src = photo.src;
      img.alt = "";
      img.loading = "lazy";
      img.onerror = placeholder;
      box.appendChild(img);
    } else { placeholder(); }
    return box;
  }

  function seat(d, index) {
    var li = el("li", "gx-seat" + (d.asset ? "" : " is-open"));
    li.style.setProperty("--i", String(index));
    li.setAttribute("data-slot", d.slot);
    if (!d.asset) {
      li.appendChild(el("span", "gx-seat-empty-label", "Open seat"));
      li.appendChild(el("span", "gx-seat-empty-pos", "Driver " + (index + 1)));
      return li;
    }
    var a = d.asset;
    li.style.setProperty("--team", color(a.team));
    var photo = portrait(a.code);
    if (a.car_number) { photo.appendChild(el("span", "gx-seat-no", String(a.car_number))); }
    photo.appendChild(el("span", "gx-seat-pos", "D" + (index + 1)));
    li.appendChild(photo);
    var info = el("span", "gx-seat-info");
    info.appendChild(el("span", "gx-seat-code", a.code));
    info.appendChild(el("span", "gx-seat-name", a.name));
    info.appendChild(el("span", "gx-seat-team", a.team));
    info.appendChild(el("span", "gx-seat-price", money(a.price_tenths)));
    li.appendChild(info);
    li.setAttribute("role", "button");
    li.setAttribute("tabindex", "0");
    li.setAttribute("aria-label", "Open profile of " + a.name + ", driver " + (index + 1) + ", " + a.team + ", " + money(a.price_tenths));
    return li;
  }

  function bay(model) {
    var c = model.constructor;
    var section = el("section", "gx-bay" + (c ? "" : " is-empty"));
    section.style.setProperty("--team", c ? color(c.team) : "#4a4f57");
    if (c) {
      section.setAttribute("role", "button");
      section.setAttribute("tabindex", "0");
      section.setAttribute("aria-label", "Open profile of " + c.name + ", constructor, " + money(c.price_tenths));
    }
    section.appendChild(el("div", "gx-bay-light"));
    section.appendChild(el("div", "gx-bay-floor"));
    var wrap = el("div", "gx-car-wrap");
    var car = el("div", "gx-car");
    car.appendChild(window.LO_CAR ? window.LO_CAR.element(c ? c.team : "", { label: c ? "Car of " + c.name : "No constructor signed yet" }) : document.createTextNode(""));
    wrap.appendChild(car);
    wrap.appendChild(el("div", "gx-shadow"));
    section.appendChild(wrap);

    var plate = el("div", "gx-plate");
    plate.appendChild(el("span", "gx-plate-label", c ? "Constructor" : "No constructor yet"));
    plate.appendChild(el("h3", "gx-plate-name", c ? c.name : "Open garage"));
    var sub = c ? (c.mates && c.mates.length ? c.mates.join(" + ") + " \u00b7 " : "") + money(c.price_tenths) : (model.emptyNote || "Sign a constructor in the market");
    plate.appendChild(el("p", "gx-plate-sub", sub));
    section.appendChild(plate);
    return section;
  }

  // semicircle gauge: the value arc is drawn on a path of length 100, so the percentage is the dash length
  function gauge(model) {
    var pct = model.budgetTenths > 0 ? Math.max(0, Math.min(100, model.spentTenths / model.budgetTenths * 100)) : 0;
    var box = el("div", "gx-gauge");
    box.appendChild(el("span", "gx-wall-label", "Budget"));
    box.setAttribute("role", "img");
    box.setAttribute("aria-label", "Budget: " + money(model.spentTenths) + " spent of " + money(model.budgetTenths) + (model.budgetTenths >= model.spentTenths ? ", " + money(model.budgetTenths - model.spentTenths) + " left" : ", over budget"));
    var svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 160 96");
    svg.setAttribute("class", "gx-gauge-svg");
    svg.setAttribute("aria-hidden", "true");
    var ticks = "";
    [0, 25, 50, 75, 100].forEach(function (p) {
      var th = Math.PI * (1 - p / 100);
      var x1 = 80 + 58 * Math.cos(th), y1 = 84 - 58 * Math.sin(th);
      var x2 = 80 + 74 * Math.cos(th), y2 = 84 - 74 * Math.sin(th);
      ticks += '<line class="gx-tick" x1="' + x1.toFixed(1) + '" y1="' + y1.toFixed(1) + '" x2="' + x2.toFixed(1) + '" y2="' + y2.toFixed(1) + '"/>';
    });
    svg.innerHTML = ticks +
      '<path class="gx-gauge-track" d="M14 84 A66 66 0 0 1 146 84" pathLength="100"/>' +
      '<path class="gx-gauge-val" d="M14 84 A66 66 0 0 1 146 84" pathLength="100" style="stroke-dasharray:0 100" data-pct="' + pct.toFixed(2) + '"/>';
    box.appendChild(svg);
    var read = el("div", "gx-gauge-read");
    read.appendChild(el("span", "gx-gauge-spent", money(model.spentTenths)));
    var left = model.budgetTenths - model.spentTenths;
    read.appendChild(el("span", "gx-gauge-left", left >= 0 ? money(left) + " left" : "over by " + money(-left)));
    box.appendChild(read);
    box.appendChild(el("span", "gx-gauge-end gx-gauge-end-a", "$0"));
    box.appendChild(el("span", "gx-gauge-end gx-gauge-end-b", money(model.budgetTenths)));
    return box;
  }

  function ticker() {
    var box = el("div", "gx-ticker");
    box.appendChild(el("span", "gx-wall-label", "Season points"));
    var digits = el("div", "gx-digits");
    digits.id = "gx-digits";
    box.appendChild(digits);
    var meta = el("p", "gx-ticker-meta");
    var rank = el("span", "gx-rank");
    rank.id = "gx-rank";
    meta.appendChild(rank);
    var note = el("span", "gx-ticker-note");
    note.id = "gx-ticker-note";
    meta.appendChild(note);
    box.appendChild(meta);
    return box;
  }

  function pips(model) {
    var box = el("div", "gx-pips");
    box.appendChild(el("span", "gx-wall-label", "Transfers"));
    var t = model.transfers;
    var row = el("div", "gx-pip-row");
    var free = t ? t.free : 0;
    for (var i = 1; i <= Math.max(free, 0); i++) {
      row.appendChild(el("span", "gx-pip" + (t && !t.first && i <= t.used ? " is-used" : ""), ""));
    }
    box.appendChild(row);
    var text = "";
    if (!t) { text = "Counted when you save"; }
    else if (t.first) { text = "First team: free"; }
    else if (t.used > t.free) { text = t.used + " used, " + (t.used - t.free) + " extra = " + ((t.used - t.free) * model.penaltyPerTransfer) + " points off"; }
    else { text = t.used + " of " + t.free + " free used"; }
    var p = el("p", "gx-pips-text" + (t && !t.first && t.used > t.free ? " is-penalty" : ""), text);
    box.appendChild(p);
    return box;
  }

  // ---------- stats (can change without redrawing the whole garage) ----------

  function setDigits(value) {
    var node = document.getElementById("gx-digits");
    if (!node) { return; }
    var text = String(Math.max(0, Math.round(value)));
    while (text.length < 3) { text = "0" + text; }
    node.textContent = "";
    var lead = true;
    for (var i = 0; i < text.length; i++) {
      var dim = lead && text[i] === "0" && i < text.length - 1;
      if (!dim) { lead = false; }
      node.appendChild(el("span", "gx-digit" + (dim ? " is-dim" : ""), text[i]));
    }
  }

  function countTo(target) {
    var node = document.getElementById("gx-digits");
    if (!node) { return; }
    node.setAttribute("data-value", String(target));
    node.setAttribute("role", "img");
    node.setAttribute("aria-label", target + " points");
    var from = lastPoints === null ? 0 : lastPoints;
    lastPoints = target;
    if (reducedMotion() || from === target || !window.requestAnimationFrame) { setDigits(target); return; }
    var start = null;
    var ms = Math.min(900, 350 + Math.abs(target - from) * 6);
    function frame(now) {
      if (start === null) { start = now; }
      var k = Math.min(1, (now - start) / ms);
      var eased = 1 - Math.pow(1 - k, 3);
      setDigits(from + (target - from) * eased);
      if (k < 1) { window.requestAnimationFrame(frame); } else { setDigits(target); }
    }
    window.requestAnimationFrame(frame);
  }

  function renderStats(model) {
    countTo(model.points || 0);
    var rank = document.getElementById("gx-rank");
    var note = document.getElementById("gx-ticker-note");
    if (rank) {
      rank.textContent = "";
      if (model.rank) {
        rank.appendChild(el("b", "", "P" + model.rank));
        rank.appendChild(document.createTextNode(" of " + model.size));
        rank.classList.remove("is-none");
      } else {
        rank.textContent = "No points yet";
        rank.classList.add("is-none");
      }
    }
    if (note) { note.textContent = model.provisional ? "* provisional weekend" : ""; }
  }

  function growGauge() {
    if (!root) { return; }
    var v = root.querySelector(".gx-gauge-val");
    if (!v) { return; }
    var pct = v.getAttribute("data-pct");
    if (reducedMotion() || !window.requestAnimationFrame) { v.style.strokeDasharray = pct + " 100"; return; }
    v.style.strokeDasharray = "0 100";
    window.requestAnimationFrame(function () { window.requestAnimationFrame(function () { v.style.strokeDasharray = pct + " 100"; }); });
  }

  function playEnter() {
    if (!root) { return; }
    lastEntered = Date.now();
    root.classList.remove("gx-enter");
    void root.offsetWidth;                       // restart the CSS animation
    if (!reducedMotion()) { root.classList.add("gx-enter"); }
    growGauge();
  }

  // ---------- public ----------

  function structure(model) {
    return JSON.stringify([model.empty, model.unsaved, model.emptyNote, model.eventName, model.budgetTenths, model.spentTenths,
      model.constructor ? [model.constructor.name, model.constructor.price_tenths, (model.constructor.mates || []).join(",")] : null,
      model.drivers.map(function (d) { return d.asset ? d.asset.asset_id : null; }),
      model.transfers ? [model.transfers.first, model.transfers.used, model.transfers.free] : null]);
  }

  function render(host, model) {
    var sig = structure(model);
    if (host.firstChild && sig === lastStructure) { renderStats(model); return; }
    lastStructure = sig;
    root = el("div", "gx" + (model.empty ? " is-empty" : ""));
    if (model.unsaved || !model.empty) {
      var status = el("p", "gx-team-status" + (model.unsaved ? " is-unsaved" : ""),
        model.unsaved ? "Unsaved changes in Market" : "Saved team");
      status.setAttribute("role", "status");
      root.appendChild(status);
    }
    root.appendChild(bay(model));

    var lineup = el("ol", "gx-lineup");
    lineup.setAttribute("aria-label", "Your drivers");
    model.drivers.forEach(function (d, i) { lineup.appendChild(seat(d, i)); });
    root.appendChild(lineup);

    var wall = el("section", "gx-wall");
    wall.setAttribute("aria-label", "Pit wall");
    wall.appendChild(gauge(model));
    wall.appendChild(ticker());
    wall.appendChild(pips(model));
    root.appendChild(wall);

    host.textContent = "";
    host.appendChild(root);
    renderStats(model);
    playEnter();
  }

  function enter() {
    if (root && Date.now() - lastEntered > ENTER_AGAIN_MS) { playEnter(); }
  }

  window.LO_GARAGE = { render: render, enter: enter };
})();
