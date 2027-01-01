// Lights Out: Driver Market page (the separate fantasy game). Four places: Garage (your saved team, read only), Market (pick and
// change the team), Leaderboard and Weekends.
// The browser only shows and edits the four slots. Every rule (budget, deadline, transfers, who may see what) is checked by the
// database functions fantasy_market_state, fantasy_save_team, fantasy_leaderboard and fantasy_event_breakdown. The transfer
// preview here is advice only: the server's answer after saving is the one that counts.
(function () {
  "use strict";

  var SEASON = 2027;
  var SLOTS = ["d1", "d2", "d3", "c"];
  var cfg = window.APP_CONFIG || {};

  function byId(id) { return document.getElementById(id); }
  var gate = byId("gate");
  var gateTitle = byId("gate-title");
  var gateText = byId("gate-text");
  var content = byId("mk-content");
  var messageEl = byId("mk-message");
  var contextEl = byId("mk-context");

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) { n.className = cls; }
    if (text !== undefined) { n.textContent = text; }
    return n;
  }

  function setMessage(kind, text) {
    messageEl.className = "message" + (kind ? " " + kind : "");
    messageEl.textContent = text || "";
  }

  function showGate(title, text) {
    gateTitle.textContent = title;
    gateText.textContent = text;
    gate.hidden = false;
    content.hidden = true;
  }

  if (!window.supabase || !cfg.SUPABASE_URL || !cfg.SUPABASE_PUBLISHABLE_KEY ||
      String(cfg.SUPABASE_PUBLISHABLE_KEY).indexOf("PASTE_") === 0) {
    showGate("Not available", "Site configuration is incomplete.");
    return;
  }
  var client = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_PUBLISHABLE_KEY);

  // ---------- small helpers ----------

  var TEAM_COLORS = [
    ["mercedes", "#27f4d2"], ["ferrari", "#e8002d"], ["mclaren", "#ff8000"], ["red bull", "#3671c6"],
    ["haas", "#b6babd"], ["rb f1", "#6692ff"], ["racing bulls", "#6692ff"], ["audi", "#8e949c"],
    ["alpine", "#0093cc"], ["williams", "#64c4ff"], ["cadillac", "#d0d4da"], ["aston", "#229971"]
  ];
  function teamColor(name) {
    var lower = String(name || "").toLowerCase();
    for (var i = 0; i < TEAM_COLORS.length; i++) {
      if (lower.indexOf(TEAM_COLORS[i][0]) !== -1) { return TEAM_COLORS[i][1]; }
    }
    return "#7a7f87";
  }

  var SILHOUETTE =
    '<svg viewBox="0 0 100 125" aria-hidden="true" focusable="false">' +
    '<path class="sil-body" d="M6 125C6 100 26 91 50 91S94 100 94 125Z"/>' +
    '<path class="sil-helmet" d="M29 54C29 29 38 17 50 17S71 29 71 54C71 72 62 87 50 87S29 72 29 54Z"/>' +
    '<path class="sil-visor" d="M32 47H68V59C61 64 39 64 32 59Z"/>' +
    '<rect class="sil-stripe" x="46" y="17" width="8" height="20"/></svg>';

  function money(tenths) { return "$" + (tenths / 10).toFixed(1) + "M"; }

  function untilText(ms) {
    var minutes = Math.max(0, Math.floor(ms / 60000));
    var days = Math.floor(minutes / 1440);
    var hours = Math.floor((minutes % 1440) / 60);
    var mins = minutes % 60;
    if (days > 0) { return days + " d " + hours + " h"; }
    if (hours > 0) { return hours + " h " + mins + " min"; }
    return mins + " min";
  }

  function whenText(ms) {
    return new Date(ms).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  }

  function errorText(error) {
    var text = error && error.message ? String(error.message) : "Something went wrong. Try again.";
    return text.replace(/^[A-Z0-9]{5}:\s*/, "");
  }

  function sameSlots(a, b) {
    for (var i = 0; i < SLOTS.length; i++) {
      if ((a[SLOTS[i]] || null) !== (b[SLOTS[i]] || null)) { return false; }
    }
    return true;
  }

  // ---------- state ----------

  var market = null;           // the answer of fantasy_market_state
  var assets = {};             // asset_id -> asset
  var slots = { d1: null, d2: null, d3: null, c: null };   // the team on screen
  var saved = { d1: null, d2: null, d3: null, c: null };   // the team the server has
  var preview = null;          // { ok, events, log, meta, subsOut } for the transfer preview
  var busy = false;
  var timer = null;
  var currentView = "garage";
  var myRow = null;            // my line of the leaderboard (points and rank), for the garage
  var myRank = null;
  var boardSize = 0;

  // ---------- loading ----------

  function loadPreview() {
    preview = { ok: false, events: [], log: [], meta: {}, subsOut: {} };
    var eventId = market && market.event ? market.event.id : null;
    return Promise.all([
      client.from("events").select("id, round, name").eq("season", SEASON).order("round", { ascending: true }),
      client.from("fantasy_team_log").select("id, target_event_id, slot, asset_id").eq("season", SEASON).order("id", { ascending: true }),
      client.from("fantasy_assets").select("id, kind, driver_id, team_name").eq("season", SEASON),
      eventId ? client.from("driver_substitutions").select("out_driver_id").eq("event_id", eventId) : Promise.resolve({ data: [] })
    ]).then(function (res) {
      preview.events = (res[0] && res[0].data) || [];
      if (res[0] && res[0].error) { return; }
      if (res[1] && res[1].error) { return; }
      preview.log = (res[1] && res[1].data) || [];
      ((res[2] && res[2].data) || []).forEach(function (a) { preview.meta[a.id] = a; });
      ((res[3] && res[3].data) || []).forEach(function (s) { preview.subsOut[s.out_driver_id] = true; });
      preview.ok = !(res[2] && res[2].error) && !(res[3] && res[3].error);
    }).catch(function () { preview.ok = false; });
  }

  function loadMarket(keepMessage) {
    return client.rpc("fantasy_market_state", { p_season: SEASON }).then(function (result) {
      if (result.error) {
        if (result.error.code === "42501") {
          showGate("Members only", "The Driver Market is for members of the league. Join the league on the Account page first.");
        } else {
          showGate("Not available", errorText(result.error));
        }
        return null;
      }
      market = result.data;
      assets = {};
      (market.assets || []).forEach(function (a) { assets[a.asset_id] = a; });
      var roster = market.roster || {};
      SLOTS.forEach(function (s) { saved[s] = roster[s] || null; slots[s] = saved[s]; });
      gate.hidden = true;
      content.hidden = false;
      if (!keepMessage) { setMessage("", ""); }
      return loadPreview().then(loadSeason).then(function () { build(); refresh(); renderInsight(); });
    });
  }

  // ---------- building the page (once per load, so focus is not lost while picking) ----------

  function isOpen() { return !!market && market.state === "open"; }

  var qEl = byId("mk-q");
  var sortEl = byId("mk-sort");
  var affordEl = byId("mk-f-afford");
  var unsignedEl = byId("mk-f-unsigned");

  // ---------- the 2026 season figures (a static file: data/stats-2026.json) ----------

  var stats = null;            // null until the file has loaded, or if it could not be loaded
  var statsFailed = false;

  function statsOf(a) {
    if (!stats) { return null; }
    var group = a.kind === "driver" ? stats.drivers : stats.constructors;
    var key = a.kind === "driver" ? a.code : a.team;
    return Object.prototype.hasOwnProperty.call(group, key) ? group[key] : null;
  }

  var season = null;           // real 2027 points from approved results, or null if they could not be read

  function newOf(a) {
    if (!season || !season.count) { return null; }
    var group = a.kind === "driver" ? season.drivers : season.constructors;
    var key = a.kind === "driver" ? a.code : a.team;
    return Object.prototype.hasOwnProperty.call(group, key) ? group[key] : null;
  }

  function pointsOf(a, year) {
    var s = year === 2027 ? newOf(a) : statsOf(a);
    return s ? s.points : null;
  }

  function racesOf(year) {
    return year === 2027 ? (season ? season.races : 0) : (stats && stats.meta ? stats.meta.raceCount : 0);
  }

  function fillPoints(node, a) {
    var year = sortEl.value.indexOf("new") === 0 ? 2027 : 2026;
    var p = pointsOf(a, year);
    node.textContent = p === null ? "No " + year + " points" : p + " pts in " + year;
  }

  function loadSeason() {
    var ids = preview.events.map(function (e) { return e.id; });
    var done = function (r) { if (r.error) { throw r.error; } return r.data || []; };
    return Promise.all([
      client.from("sessions").select("id, event_id, session_type").in("event_id", ids).then(done),
      client.from("results").select("session_id, data").eq("status", "approved").then(done),
      client.from("drivers").select("id, code, team_name").eq("season", SEASON).then(done)
    ]).then(function (res) {
      season = window.LO_INSIGHT.compute(preview.events, res[0], res[1], res[2]);
    }).catch(function () { season = null; });
  }

  // results are approved while a tab is open: read them again when the player comes back to it
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState !== "visible" || !market || content.hidden) { return; }
    var before = season;
    loadSeason().then(function () {
      if (!season) { season = before; }      // keep what we had if this read failed
      reorder();
      renderInsight();
    });
  });

  function renderInsight() {
    Array.prototype.forEach.call(sortEl.options, function (o) {
      if (o.value.indexOf("new") === 0) { o.disabled = !(season && season.count); }
    });
    window.LO_INSIGHT.render({ assets: market.assets || [], points: pointsOf, has2027: !!(season && season.count),
      races: racesOf, season: function () { return season; }, detail: newOf, past: statsOf, money: money, color: teamColor, open: openProfile });
  }

  function loadStats() {
    return window.fetch("data/stats-2026.json").then(function (r) {
      if (!r.ok) { throw new Error("stats " + r.status); }
      return r.json();
    }).then(function (data) {
      if (!data || !data.drivers || !data.constructors) { throw new Error("stats format"); }
      stats = data;
      Array.prototype.forEach.call(sortEl.options, function (o) { if (o.value.indexOf("pts") === 0) { o.disabled = false; } });
      Object.keys(cards).forEach(function (id) { fillPoints(cards[id].points, assets[id]); });
      if (market) { renderInsight(); }
    }).catch(function () {
      statsFailed = true;
      byId("mk-stats-failed").hidden = false;
    });
  }

  function seasonBlock(a) {
    var s = newOf(a);
    var note = s ? "" : !season ? "The 2027 results could not be loaded." : "No approved 2027 results yet.";
    return { title: "2027 season", rows: s ? [["Points so far", String(s.points)]].concat(s.rows.slice().reverse()) : [], note: note };
  }

  function statsBlock(a) {
    var title = "2026 (last season)";
    var s = statsOf(a);
    if (!s) {
      return { title: title, rows: [], note: stats ? "No 2026 figures for " + a.name + "." :
        statsFailed ? "The 2026 figures could not be loaded." : "The 2026 figures are still loading. Open the profile again in a moment." };
    }
    var rows = [["Championship position", "P" + s.position], ["Points", String(s.points)]];
    if (a.kind === "driver") { rows.push(["Wins", String(s.wins)], ["Podiums", String(s.podiums)]); }
    return { title: title, rows: rows, note: "" };
  }

  // the order of the cards: by price or by 2026 points; assets without figures go last
  function sortList(list) {
    var year = sortEl.value.indexOf("new") === 0 ? 2027 : 2026;
    var byPoints = /^(new|pts)/.test(sortEl.value);
    var dir = /asc$/.test(sortEl.value) ? -1 : 1;
    return list.slice().sort(function (a, b) {
      if (byPoints) {
        var x = pointsOf(a, year), y = pointsOf(b, year);
        if ((x === null) !== (y === null)) { return x === null ? 1 : -1; }
        if (x !== null && x !== y) { return dir * (y - x); }
        if (b.price_tenths !== a.price_tenths) { return b.price_tenths - a.price_tenths; }
        return String(a.name).localeCompare(String(b.name));
      }
      if (b.price_tenths !== a.price_tenths) { return dir * (b.price_tenths - a.price_tenths); }
      return String(a.name).localeCompare(String(b.name));
    });
  }

  // ---------- cards: the market of drivers and constructors ----------

  var cards = {};              // asset_id -> { root, open, quick, portrait, hover }
  var lastSpent = null;
  var lastPreviewCar = "";
  var openerOf = null;

  function buildPortrait(code) {
    var portrait = el("span", "tile-portrait");
    var all = window.LO_PORTRAITS || {};
    var photo = all[String(code || "").toLowerCase()] || null;
    function placeholder() { portrait.textContent = ""; portrait.innerHTML = SILHOUETTE; }
    if (photo) {
      var img = document.createElement("img");
      img.src = photo.src;
      img.alt = "";
      img.loading = "lazy";
      img.onerror = placeholder;
      portrait.appendChild(img);
    } else { placeholder(); }
    return portrait;
  }

  function thumbFor(a) {
    var thumb = el("span", "mk-thumb" + (a.kind === "constructor" ? " is-car" : ""));
    if (a.kind === "constructor") {
      if (window.LO_CAR) { thumb.appendChild(window.LO_CAR.element(a.team, { label: "" })); }
    } else {
      thumb.appendChild(buildPortrait(a.code));
    }
    return thumb;
  }

  function teammateOf(a) {
    var found = null;
    (market.assets || []).forEach(function (x) {
      if (!found && x.kind === "driver" && x.team === a.team && x.asset_id !== a.asset_id && x.selectable) { found = x; }
    });
    return found;
  }

  function constructorOf(a) {
    var found = null;
    (market.assets || []).forEach(function (x) { if (!found && x.kind === "constructor" && x.team === a.team) { found = x; } });
    return found;
  }

  function makeCard(a) {
    var root = el("div", "mk-card");
    root.setAttribute("data-id", a.asset_id);
    var open = document.createElement("button");
    open.type = "button";
    open.className = "tile mk-open";
    open.style.setProperty("--team", teamColor(a.team));
    open.setAttribute("aria-label", "Open the profile of " + a.name);
    var portrait = buildPortrait(a.code);
    var hover = el("span", "mk-hover");
    portrait.appendChild(hover);
    open.appendChild(portrait);
    if (a.car_number) { open.appendChild(el("span", "tile-number", String(a.car_number))); }
    var info = el("span", "tile-info");
    info.appendChild(el("span", "tile-code", a.code));
    info.appendChild(el("span", "tile-name", a.name));
    info.appendChild(el("span", "tile-team", a.team));
    info.appendChild(el("span", "mk-price", money(a.price_tenths)));
    var points = el("span", "mk-pts");
    fillPoints(points, a);
    info.appendChild(points);
    open.appendChild(info);
    open.addEventListener("click", function () { openProfile(a.asset_id, open); });
    var quick = el("button", "mk-quick", "Sign");
    quick.type = "button";
    quick.addEventListener("click", function () { toggle(a.asset_id, portrait); });
    root.appendChild(open);
    root.appendChild(quick);
    cards[a.asset_id] = { root: root, open: open, quick: quick, portrait: portrait, hover: hover, points: points };
    return root;
  }

  function makeConCard(a) {
    var root = el("div", "mk-card mk-card-con");
    root.setAttribute("data-id", a.asset_id);
    var open = document.createElement("button");
    open.type = "button";
    open.className = "mk-con mk-open";
    open.style.setProperty("--team", teamColor(a.team));
    open.setAttribute("aria-label", "Open the profile of " + a.name);
    var car = el("span", "mk-con-car");
    if (window.LO_CAR) { car.appendChild(window.LO_CAR.element(a.team, { label: "" })); }
    open.appendChild(car);
    open.appendChild(el("span", "mk-con-name", a.name));
    open.appendChild(el("span", "mk-con-price", money(a.price_tenths)));
    var points = el("span", "mk-pts");
    fillPoints(points, a);
    open.appendChild(points);
    open.addEventListener("click", function () { openProfile(a.asset_id, open); });
    var quick = el("button", "mk-quick", "Sign");
    quick.type = "button";
    quick.addEventListener("click", function () { toggle(a.asset_id, car); });
    root.appendChild(open);
    root.appendChild(quick);
    cards[a.asset_id] = { root: root, open: open, quick: quick, portrait: car, hover: null, points: points };
    return root;
  }

  // ---------- search, filters and sort (they only change what is shown, never the team) ----------

  function plain(text) {
    return String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  }

  // "Affordable" looks at the money only, not at free seats. A signed card is already paid for.
  function affordable(a) {
    if (inTeam(a.asset_id)) { return true; }
    if (a.kind === "driver" && !a.selectable) { return false; }
    var left = market.budget_tenths - total();
    if (a.kind === "constructor" && slots.c && assets[slots.c]) { left += assets[slots.c].price_tenths; }
    return a.price_tenths <= left;
  }

  function matches(a) {
    var q = plain(qEl.value).trim();
    if (q && plain(a.name + " " + a.team + " " + (a.code || "")).indexOf(q) === -1) { return false; }
    if (unsignedEl.checked && inTeam(a.asset_id)) { return false; }
    return !affordEl.checked || affordable(a);
  }

  function applyFilters() {
    var shown = { driver: 0, constructor: 0 };
    var all = 0;
    var focused = document.activeElement;
    var lostFocus = false;
    Object.keys(cards).forEach(function (id) {
      var ok = matches(assets[id]);
      if (!ok && cards[id].root.contains(focused)) { lostFocus = true; }
      cards[id].root.hidden = !ok;
      all += 1;
      if (ok) { shown[assets[id].kind] += 1; }
    });
    byId("mk-drivers-none").hidden = shown.driver > 0;
    byId("mk-cons-none").hidden = shown.constructor > 0;
    var countEl = byId("mk-tools-count");
    var text = "Showing " + (shown.driver + shown.constructor) + " of " + all;
    if (countEl.textContent !== text) { countEl.textContent = text; }   // announce only real changes
    if (lostFocus) { countEl.focus({ preventScroll: true }); }
  }

  function reorder() {
    var list = (market && market.assets) || [];
    byId("mk-pick").classList.toggle("is-by-points", /^(new|pts)/.test(sortEl.value));
    Object.keys(cards).forEach(function (id) { fillPoints(cards[id].points, assets[id]); });
    sortList(list).forEach(function (a) {
      var card = cards[a.asset_id];
      if (card) { card.root.parentNode.appendChild(card.root); }
    });
  }

  qEl.addEventListener("input", function () { if (market) { applyFilters(); } });
  [affordEl, unsignedEl].forEach(function (n) { n.addEventListener("change", function () { if (market) { applyFilters(); } }); });
  sortEl.addEventListener("change", reorder);

  function build() {
    var drivers = byId("mk-drivers");
    var cons = byId("mk-cons");
    drivers.textContent = "";
    cons.textContent = "";
    cards = {};
    lastSpent = null;
    lastPreviewCar = "";
    var list = market.assets || [];
    sortList(list.filter(function (a) { return a.kind === "driver"; })).forEach(function (a) { drivers.appendChild(makeCard(a)); });
    sortList(list.filter(function (a) { return a.kind === "constructor"; })).forEach(function (a) { cons.appendChild(makeConCard(a)); });
    byId("mk-pick").hidden = !isOpen();
    var closed = byId("mk-closed");
    closed.hidden = isOpen();
    closed.textContent = market.state === "disabled" ? "The Driver Market is not open yet." :
      market.state === "lock_time_unknown" ? "The market opens as soon as the session times of this weekend are known." :
      "No weekend is open for changes right now.";
    contextEl.textContent = market.event ? market.event.name : "";
  }

  // ---------- the team on screen ----------

  function total() {
    var sum = 0;
    SLOTS.forEach(function (s) { if (slots[s] && assets[slots[s]]) { sum += assets[slots[s]].price_tenths; } });
    return sum;
  }

  function inTeam(id) {
    for (var i = 0; i < SLOTS.length; i++) { if (slots[SLOTS[i]] === id) { return SLOTS[i]; } }
    return null;
  }

  function firstFreeDriverSlot() {
    var free = null;
    ["d1", "d2", "d3"].forEach(function (s) { if (!free && !slots[s]) { free = s; } });
    return free;
  }

  // can this asset be signed right now? (advice for the buttons: the server still decides when you save)
  function canSign(id) {
    var a = assets[id];
    if (!a) { return { ok: false, reason: "Unknown signing." }; }
    if (!isOpen()) { return { ok: false, reason: "The market is closed." }; }
    var left = market.budget_tenths - total();
    if (a.kind === "constructor") {
      var swapLeft = left + (slots.c && assets[slots.c] ? assets[slots.c].price_tenths : 0);
      if (a.price_tenths > swapLeft) { return { ok: false, reason: "Needs " + money(a.price_tenths - swapLeft) + " more budget." }; }
      return { ok: true };
    }
    if (!a.selectable) { return { ok: false, reason: "Not on the grid this weekend." }; }
    if (!firstFreeDriverSlot()) { return { ok: false, reason: "Your team already has three drivers. Release one first." }; }
    if (a.price_tenths > left) { return { ok: false, reason: "Needs " + money(a.price_tenths - left) + " more budget." }; }
    return { ok: true };
  }

  function visibleRect(node) { return window.LO_FX ? window.LO_FX.rectOf(node) : null; }

  // where a signed asset lands: its place in the garage preview, or its chip in the phone dock
  function landingFor(slot) {
    var thumb = document.querySelector('#mk-slots [data-slot="' + slot + '"] .mk-thumb');
    if (visibleRect(thumb)) { return thumb; }
    return document.querySelector('#mk-chips [data-slot="' + slot + '"]');
  }

  function sign(id, source) {
    if (busy) { return; }
    var a = assets[id];
    var check = canSign(id);
    if (!check.ok) { setMessage("error", check.reason); return; }
    var slot = a.kind === "constructor" ? "c" : firstFreeDriverSlot();
    var lifted = window.LO_FX ? window.LO_FX.lift(source) : null;      // copy of his portrait, where it is now
    slots[slot] = id;
    setMessage("", "");
    refresh();
    arrive(slot, lifted);
  }

  function arrive(slot, lifted) {
    var target = landingFor(slot);
    if (!lifted || !lifted.clone || !target) { if (lifted) { lifted.drop(); } return; }
    var thumb = target;
    thumb.style.visibility = "hidden";
    lifted.go(visibleRect(target), { duration: 460 }).then(function () {
      thumb.style.visibility = "";
      if (window.LO_FX) { window.LO_FX.pop(thumb.closest(".mk-slot") || thumb); }
    });
  }

  function release(id) {
    if (busy) { return; }
    var where = inTeam(id);
    if (!where) { return; }
    var thumb = document.querySelector('#mk-slots [data-slot="' + where + '"] .mk-thumb');
    var lifted = window.LO_FX && visibleRect(thumb) ? window.LO_FX.lift(thumb) : null;
    slots[where] = null;
    setMessage("", "");
    refresh();
    if (lifted && lifted.clone) {
      var card = cards[id];
      var to = card ? visibleRect(card.portrait) : null;
      lifted.go(to, { duration: 380, fade: true });
    }
  }

  function toggle(id, source) {
    if (!isOpen() || busy) { return; }
    if (inTeam(id)) { release(id); } else { sign(id, source); }
  }

  // advice only: the number of slots that differ from the previous weekend's roster (see fantasy_transfer_count)
  function transferPreview(team) {
    if (!preview || !preview.ok || !market || !market.event) { return null; }
    var rounds = {};
    preview.events.forEach(function (e) { rounds[e.id] = e.round; });
    var round = market.event.round;
    var history = preview.log.some(function (r) { return rounds[r.target_event_id] < round; });
    if (!history) { return { used: 0, first: true }; }
    var prevRound = 0;
    preview.events.forEach(function (e) { if (e.round < round && e.round > prevRound) { prevRound = e.round; } });
    var used = 0;
    SLOTS.forEach(function (s) {
      var prev = null, best = null;
      preview.log.forEach(function (r) {
        if (r.slot !== s || rounds[r.target_event_id] > prevRound) { return; }
        var key = rounds[r.target_event_id] * 1e9 + r.id;
        if (best === null || key > best) { best = key; prev = r.asset_id; }
      });
      var next = team[s];
      if (!prev || !next || prev === next) { return; }
      var meta = preview.meta[prev];
      if (meta && meta.kind === "driver" && preview.subsOut[meta.driver_id]) { return; }
      used += 1;
    });
    return { used: used, first: false };
  }

  // ---------- the profile panel ----------

  function openProfile(id, opener, readOnly) {
    var a = assets[id];
    if (!a) { return; }
    if (!window.LO_PROFILE) { if (!readOnly) { toggle(id, opener); } return; }
    var picked = inTeam(id);
    if (readOnly) {
      picked = null;
      SLOTS.forEach(function (s) { if (saved[s] === id) { picked = s; } });
    }
    var check = picked ? { ok: true } : canSign(id);
    var left = readOnly ? 0 : market.budget_tenths - total();
    var facts = [];
    var visual;
    if (a.kind === "driver") {
      visual = buildPortrait(a.code);
      var mate = teammateOf(a);
      var con = constructorOf(a);
      facts.push(["Car number", a.car_number ? String(a.car_number) : "-"]);
      facts.push(["Teammate", mate ? mate.code + " \u00b7 " + money(mate.price_tenths) : "none this weekend"]);
      facts.push(["His constructor", con ? con.name + " \u00b7 " + money(con.price_tenths) : "-"]);
      facts.push(["Seat in your team", picked ? (picked === "c" ? "Constructor" : "Driver " + picked.slice(1)) : "Not signed"]);
    } else {
      visual = window.LO_CAR ? window.LO_CAR.element(a.team, { label: "Car of " + a.name }) : document.createElement("span");
      var mates = (market.assets || []).filter(function (x) { return x.kind === "driver" && x.team === a.team && x.selectable; });
      facts.push(["Its drivers", mates.length ? mates.map(function (m) { return m.code + " \u00b7 " + money(m.price_tenths); }).join(", ") : "-"]);
      facts.push(["Seat in your team", picked ? "Constructor" : "Not signed"]);
    }
    if (!readOnly) {
      if (picked) {
        facts.push(["If you release", "+" + money(a.price_tenths) + ": " + money(left + a.price_tenths) + " left"]);
      } else {
        var after = left - a.price_tenths + (a.kind === "constructor" && slots.c && assets[slots.c] ? assets[slots.c].price_tenths : 0);
        facts.push(["After signing", after >= 0 ? money(after) + " left" : "needs " + money(-after) + " more"]);
      }
    }
    var note = readOnly ? "" : (!isOpen() ? "The market is closed: you can look, but not sign." : (picked || check.ok ? "" : check.reason));
    var profile = {
      kind: a.kind, code: a.kind === "driver" ? a.code : "", name: a.name, team: a.team, color: teamColor(a.team),
      visual: visual, number: a.kind === "driver" ? a.car_number : null, price: money(a.price_tenths), facts: facts, note: note,
      stats: [seasonBlock(a), statsBlock(a)], opener: opener
    };
    if (!readOnly) {
      profile.action = picked ? { label: a.kind === "driver" ? "Release driver" : "Release constructor", kind: "release", disabled: !isOpen() }
        : { label: a.kind === "driver" ? "Sign driver" : "Sign constructor", kind: "sign", disabled: !check.ok };
      profile.onAction = function (rect, visualNode) {
        if (picked) { release(id); } else { sign(id, visualNode); }
      };
    }
    LO_PROFILE.open(profile);
  }

  // ---------- drawing the Market tab ----------

  function hoverText(a, left, picked) {
    var mate = a.kind === "driver" ? teammateOf(a) : null;
    var parts = [];
    if (mate) { parts.push("Teammate " + mate.code + " \u00b7 " + money(mate.price_tenths)); }
    if (picked) { parts.push("In your team"); }
    else {
      var after = left - a.price_tenths;
      parts.push(after >= 0 ? "After signing " + money(after) + " left" : "Needs " + money(-after) + " more");
    }
    return parts.join("\n");
  }

  function refresh() {
    var open = isOpen();
    var spent = total();
    var budget = market.budget_tenths;
    var left = budget - spent;
    var over = left < 0;

    // banner
    var banner = byId("mk-banner");
    var stateEl = byId("mk-state");
    var timeEl = byId("mk-time");
    banner.hidden = !(currentView === "garage" || currentView === "market");
    if (market.state === "open" && market.event && market.event.lock_at) {
      var ms = Date.parse(market.event.lock_at) - Date.now();
      banner.setAttribute("data-state", ms < 86400000 ? "soon" : "open");
      stateEl.textContent = "Market open: " + market.event.name;
      timeEl.textContent = ms > 0 ? "Team locks in " + untilText(ms) + " (" + whenText(Date.parse(market.event.lock_at)) + ")" : "Locking now";
    } else if (market.state === "lock_time_unknown") {
      banner.setAttribute("data-state", "tbc");
      stateEl.textContent = "Lock time not confirmed";
      timeEl.textContent = "The market opens for " + (market.event ? market.event.name : "the next weekend") + " once its session time is known.";
    } else if (market.state === "no_open_weekend") {
      banner.setAttribute("data-state", "locked");
      stateEl.textContent = "No weekend is open";
      timeEl.textContent = "The market opens again for the next weekend.";
    } else {
      banner.setAttribute("data-state", "info");
      stateEl.textContent = "The Driver Market is not open yet";
      timeEl.textContent = "You will see your team here as soon as it opens.";
    }

    byId("mk-rules").textContent = "Build a team of three drivers and one constructor within " + money(budget) +
      ". Race and Sprint finishing points count for each of them, plus pole position (+5) and fastest lap (+2) for drivers. " +
      market.free_transfers + " transfers per weekend are free, each extra one costs " + market.transfer_penalty + " points.";

    // budget
    var budgetBox = byId("mk-budget");
    budgetBox.hidden = false;
    budgetBox.classList.toggle("is-over", over);
    var spentEl = byId("mk-spent");
    if (window.LO_FX && lastSpent !== null && lastSpent !== spent) { window.LO_FX.count(spentEl, lastSpent, spent, money); }
    else { spentEl.textContent = money(spent); }
    lastSpent = spent;
    byId("mk-of").textContent = "of " + money(budget);
    var leftText = over ? "Over budget by " + money(-left) : money(left) + " left";
    byId("mk-left").textContent = leftText;
    byId("mk-dock-left").textContent = leftText;
    byId("mk-fill").style.width = Math.min(100, Math.round(spent / budget * 100)) + "%";

    // transfers
    var tp = transferPreview(slots);
    var tEl = byId("mk-transfers");
    tEl.classList.remove("is-penalty");
    if (!open) {
      tEl.textContent = "";
    } else if (tp === null) {
      tEl.textContent = "Transfers are counted when you save.";
    } else if (tp.first) {
      tEl.textContent = "First team: building it is free.";
    } else {
      var extra = Math.max(tp.used - market.free_transfers, 0);
      tEl.textContent = tp.used + (tp.used === 1 ? " transfer" : " transfers") + " this weekend, " + market.free_transfers + " free" +
        (extra > 0 ? ": " + extra + " extra = " + (extra * market.transfer_penalty) + " points off." : ".");
      if (extra > 0) { tEl.classList.add("is-penalty"); }
    }

    // the garage preview: car, four slots, and the chips of the phone dock
    var carHost = byId("mk-preview-car");
    var conAsset = slots.c ? assets[slots.c] : null;
    var carKey = conAsset ? conAsset.asset_id : "none";
    if (carKey !== lastPreviewCar) {
      lastPreviewCar = carKey;
      carHost.textContent = "";
      carHost.classList.toggle("is-empty", !conAsset);
      carHost.style.setProperty("--team", conAsset ? teamColor(conAsset.team) : "#4a4f57");
      if (window.LO_CAR) { carHost.appendChild(window.LO_CAR.element(conAsset ? conAsset.team : "", { label: conAsset ? "Car of " + conAsset.name : "No constructor signed yet" })); }
    }
    var host = byId("mk-slots");
    host.textContent = "";
    var chips = byId("mk-chips");
    chips.textContent = "";
    var labels = { d1: "Driver 1", d2: "Driver 2", d3: "Driver 3", c: "Constructor" };
    SLOTS.forEach(function (s) {
      var a = slots[s] ? assets[slots[s]] : null;
      var li = el("li", "mk-slot" + (a ? " is-filled" : ""));
      li.setAttribute("data-slot", s);
      var chip = el("li", "mk-chip" + (a ? " is-filled" : ""));
      chip.setAttribute("data-slot", s);
      if (a) {
        li.style.setProperty("--team", teamColor(a.team));
        chip.style.setProperty("--team", teamColor(a.team));
        li.appendChild(thumbFor(a));
        chip.appendChild(thumbFor(a));
        var text = el("span", "mk-slot-text");
        text.appendChild(el("span", "mk-slot-label", labels[s]));
        text.appendChild(el("span", "mk-slot-name", a.kind === "driver" ? a.code + " " + String(a.name).split(" ").slice(-1)[0] : a.name));
        text.appendChild(el("span", "mk-slot-price", money(a.price_tenths)));
        li.appendChild(text);
        if (open) {
          var rm = el("button", "mk-slot-remove", "\u00d7");
          rm.type = "button";
          rm.setAttribute("aria-label", "Release " + a.name);
          rm.addEventListener("click", function () { release(a.asset_id); });
          li.appendChild(rm);
        }
      } else {
        li.appendChild(el("span", "mk-thumb is-empty"));
        var textE = el("span", "mk-slot-text");
        textE.appendChild(el("span", "mk-slot-label", labels[s]));
        textE.appendChild(el("span", "mk-slot-name", "Empty"));
        li.appendChild(textE);
        chip.appendChild(el("span", "mk-thumb is-empty"));
      }
      host.appendChild(li);
      chips.appendChild(chip);
    });

    // the cards of the market
    var drivers = ["d1", "d2", "d3"].filter(function (s) { return slots[s]; }).length;
    Object.keys(cards).forEach(function (id) {
      var a = assets[id];
      var card = cards[id];
      var picked = !!inTeam(id);
      var check = picked ? { ok: true } : canSign(id);
      var unaffordable = !picked && /budget/.test(check.reason || "");
      card.root.classList.toggle("is-picked", picked);
      card.open.classList.toggle("is-selected", picked);
      card.open.classList.toggle("is-unaffordable", unaffordable);
      card.quick.textContent = picked ? "Release" : "Sign";
      card.quick.classList.toggle("is-release", picked);
      card.quick.disabled = !open || busy || (!picked && !check.ok);
      card.quick.setAttribute("aria-pressed", picked ? "true" : "false");
      card.quick.title = !picked && !check.ok ? (check.reason || "") : "";
      card.quick.setAttribute("aria-label", (picked ? "Release " : "Sign ") + a.name);
      if (card.hover) { card.hover.textContent = hoverText(a, left, picked); }
    });
    var dc = byId("mk-dcount");
    dc.textContent = drivers + " / 3";
    dc.classList.toggle("done", drivers === 3);
    var cc = byId("mk-ccount");
    cc.textContent = (slots.c ? 1 : 0) + " / 1";
    cc.classList.toggle("done", !!slots.c);

    applyFilters();

    // status line and save button
    var changed = !sameSlots(slots, saved);
    var statusEl = byId("mk-status");
    var saveBtn = byId("mk-save");
    var kind = "", textS = "";
    if (!open) { kind = "locked"; textS = "Market closed"; }
    else if (over) { kind = "locked"; textS = "Over budget"; }
    else if (changed) { kind = "ready"; textS = "Unsaved changes"; }
    else if (SLOTS.some(function (s) { return saved[s]; })) { kind = "saved"; textS = "Saved"; }
    else { kind = "ready"; textS = "Pick your team"; }
    statusEl.setAttribute("data-kind", kind);
    statusEl.textContent = textS;
    saveBtn.disabled = !open || busy || over || !changed;
    saveBtn.textContent = busy ? "Saving..." : "Save team";
    byId("mk-reset").disabled = busy || !changed;
    renderGarage();
  }

  // ---------- the garage: your saved team, read only ----------

  function rememberMyRank() {
    myRow = null; myRank = null; boardSize = (boardRows || []).length;
    (boardRows || []).forEach(function (r, i) { if (r.o_user === myId) { myRow = r; myRank = i + 1; } });
  }

  function loadSeasonStats() {
    return client.rpc("fantasy_leaderboard", { p_season: SEASON }).then(function (result) {
      if (result.error) { return; }
      boardRows = result.data || [];
      rememberMyRank();
      renderGarage();
    });
  }

  function stat(label, value, small) {
    var box = el("div", "mk-stat");
    box.appendChild(el("dt", "", label));
    var dd = document.createElement("dd");
    dd.appendChild(document.createTextNode(value));
    if (small) { dd.appendChild(document.createTextNode(" ")); dd.appendChild(el("small", "", small)); }
    box.appendChild(dd);
    return box;
  }

  function garageTile(a, label) {                 // plain fallback, used only if market-garage.js did not load
    var tile = el("div", "tile");
    tile.style.setProperty("--team", teamColor(a.team));
    tile.setAttribute("aria-label", label + ": " + a.name + ", " + money(a.price_tenths));
    var info = el("span", "tile-info");
    info.appendChild(el("span", "tile-code", a.code));
    info.appendChild(el("span", "tile-name", a.name));
    info.appendChild(el("span", "mk-price", money(a.price_tenths)));
    tile.appendChild(info);
    return tile;
  }

  // what the garage draws: the saved team and the numbers the database gave us (nothing is calculated here that the server decides)
  function garageModel() {
    var spent = 0;
    var drivers = ["d1", "d2", "d3"].map(function (s) {
      var a = saved[s] ? assets[saved[s]] : null;
      if (a) { spent += a.price_tenths; }
      return { slot: s, asset: a };
    });
    var c = saved.c ? assets[saved.c] : null;
    var con = null;
    if (c) {
      spent += c.price_tenths;
      con = { name: c.name, team: c.team, price_tenths: c.price_tenths,
        mates: (market.assets || []).filter(function (x) { return x.kind === "driver" && x.team === c.team && x.selectable; })
          .map(function (x) { return x.code; }) };
    }
    var count = drivers.filter(function (d) { return d.asset; }).length + (con ? 1 : 0);
    var tp = transferPreview(saved);
    var open = isOpen();
    return {
      empty: count === 0,
      unsaved: !sameSlots(slots, saved),
      emptyNote: open ? "Build your team in the market: three drivers and a constructor within " + money(market.budget_tenths) + "."
        : (market.state === "disabled" ? "The Driver Market is not open yet." : "No team to show while the market is closed."),
      eventName: market.event ? market.event.name : "",
      budgetTenths: market.budget_tenths,
      spentTenths: spent,
      penaltyPerTransfer: market.transfer_penalty,
      drivers: drivers,
      constructor: con,
      points: myRow ? myRow.o_total : 0,
      provisional: !!(myRow && myRow.o_provisional),
      rank: myRank,
      size: boardSize,
      transfers: tp ? { first: !!tp.first, used: tp.used, free: market.free_transfers } : null
    };
  }

  function renderGarage() {
    if (!market) { return; }
    var open = isOpen();
    var host = byId("gx-root");
    if (host && window.LO_GARAGE) {
      byId("mk-garage-empty").hidden = true;
      byId("mk-garage-team").hidden = true;
      var model = garageModel();
      window.LO_GARAGE.render(host, model);
      var goNew = byId("mk-go-market");
      goNew.hidden = !open;
      goNew.textContent = model.empty ? "Build your team" : "Change your team";
      return;
    }
    var empty = byId("mk-garage-empty");
    var team = byId("mk-garage-team");
    var go = byId("mk-go-market");
    var count = SLOTS.filter(function (s) { return saved[s] && assets[saved[s]]; }).length;

    go.hidden = !open;
    go.textContent = count > 0 ? "Change your team" : "Build your team";

    if (count === 0) {
      empty.hidden = false;
      team.hidden = true;
      byId("mk-garage-empty-text").textContent = open
        ? "You have no team for " + (market.event ? market.event.name : "this weekend") + " yet. Build one in the market: three drivers and a constructor within " + money(market.budget_tenths) + "."
        : (market.state === "disabled" ? "The Driver Market is not open yet. Your team will appear here once you have built it."
          : "No team to show right now. It appears here as soon as the market is open and you have built one.");
      return;
    }
    empty.hidden = true;
    team.hidden = false;
    byId("mk-garage-ev").textContent = market.event ? market.event.name : "";

    var grid = byId("mk-garage-grid");
    grid.textContent = "";
    var labels = { d1: "Driver 1", d2: "Driver 2", d3: "Driver 3" };
    var spent = 0;
    ["d1", "d2", "d3"].forEach(function (s) {
      var a = saved[s] ? assets[saved[s]] : null;
      if (!a) { return; }
      spent += a.price_tenths;
      grid.appendChild(garageTile(a, labels[s]));
    });
    var c = saved.c ? assets[saved.c] : null;
    if (c) {
      spent += c.price_tenths;
      var card = el("div", "mk-garage-con");
      card.style.setProperty("--team", teamColor(c.team));
      card.appendChild(el("span", "mk-garage-con-label", "Constructor"));
      card.appendChild(el("span", "mk-garage-con-name", c.name));
      var mates = (market.assets || []).filter(function (x) { return x.kind === "driver" && x.team === c.team && x.selectable; })
        .map(function (x) { return x.code; });
      if (mates.length) { card.appendChild(el("span", "mk-garage-con-drivers", mates.join(" + "))); }
      card.appendChild(el("span", "mk-price", money(c.price_tenths)));
      grid.appendChild(card);
    }

    var stats = byId("mk-stats");
    stats.textContent = "";
    stats.appendChild(stat("Team cost", money(spent), "of " + money(market.budget_tenths)));
    var tp = transferPreview(saved);
    if (tp) {
      stats.appendChild(stat("Transfers", tp.first ? "First team" : String(tp.used), tp.first ? "free" : "of " + market.free_transfers + " free"));
    }
    stats.appendChild(stat("Season points", myRow ? String(myRow.o_total) + (myRow.o_provisional ? " *" : "") : "0",
      myRank ? "rank " + myRank + " of " + boardSize : "no points yet"));
  }

  var garageHost = byId("gx-root");
  function openGarageProfile(target) {
    if (!target || !target.closest) { return false; }
    var seat = target.closest(".gx-seat:not(.is-open)");
    var item = seat || target.closest(".gx-bay:not(.is-empty)");
    if (!item || !garageHost.contains(item)) { return false; }
    var id = seat ? saved[seat.getAttribute("data-slot")] : saved.c;
    if (!id) { return false; }
    openProfile(id, item, true);
    return true;
  }
  garageHost.addEventListener("click", function (e) { openGarageProfile(e.target); });
  garageHost.addEventListener("keydown", function (e) {
    if (e.key !== "Enter" && e.key !== " ") { return; }
    var item = e.target && e.target.closest ? e.target.closest(".gx-seat:not(.is-open), .gx-bay:not(.is-empty)") : null;
    if (item && garageHost.contains(item)) {
      e.preventDefault();
      item.click();
    }
  });

  byId("mk-go-market").addEventListener("click", function () { show("market"); });
  byId("mk-preview-toggle").addEventListener("click", function () {
    var box = byId("mk-preview");
    var openNow = box.getAttribute("data-open") !== "true";
    box.setAttribute("data-open", openNow ? "true" : "false");
    this.setAttribute("aria-expanded", openNow ? "true" : "false");
    this.textContent = openNow ? "Hide team" : "Show team";
  });
  byId("mk-reset").addEventListener("click", function () {
    SLOTS.forEach(function (s) { slots[s] = saved[s]; });
    setMessage("", "");
    refresh();
  });

  // ---------- saving ----------

  byId("mk-form").addEventListener("submit", function (e) {
    e.preventDefault();
    if (!isOpen() || busy) { return; }
    busy = true;
    setMessage("", "");
    refresh();
    var payload = { d1: slots.d1, d2: slots.d2, d3: slots.d3, c: slots.c };
    client.rpc("fantasy_save_team", { p_season: SEASON, p_slots: payload }).then(function (result) {
      busy = false;
      if (result.error) {
        setMessage("error", errorText(result.error));
        refresh();
        return;
      }
      var r = result.data || {};
      var parts = ["Team saved for " + (market.event ? market.event.name : "this weekend") + "."];
      if (r.first_build) { parts.push("First team: no transfers used."); }
      else {
        parts.push((r.transfers_used || 0) + " transfer(s) used, " + r.free_transfers + " free" +
          (r.extra_transfers > 0 ? ": " + r.penalty_points + " points off." : "."));
      }
      loadMarket(true).then(function () { show("garage"); setMessage("success", parts.join(" ")); });
    }, function (err) {
      busy = false;
      setMessage("error", errorText(err));
      refresh();
    });
  });

  // ---------- tabs ----------

  var views = { garage: byId("mk-view-garage"), market: byId("mk-view-market"), board: byId("mk-view-board"), weekend: byId("mk-view-weekend") };
  var tabs = { garage: byId("mk-tab-garage"), market: byId("mk-tab-market"), board: byId("mk-tab-board"), weekend: byId("mk-tab-weekend") };
  var boardRows = null;

  function show(view) {
    currentView = view;
    Object.keys(views).forEach(function (k) {
      views[k].hidden = k !== view;
      tabs[k].setAttribute("aria-selected", k === view ? "true" : "false");
      tabs[k].tabIndex = k === view ? 0 : -1;      // Tab reaches the open one, the arrows move between them
    });
    byId("mk-banner").hidden = !(view === "garage" || view === "market") || !market;
    setMessage("", "");
    if (view === "garage") { loadSeasonStats(); if (window.LO_GARAGE) { window.LO_GARAGE.enter(); } }
    if (view === "board") { loadBoard(); }
    if (view === "weekend") { loadWeekendPickers(); }
  }
  Object.keys(tabs).forEach(function (k) { tabs[k].addEventListener("click", function () { show(k); }); });
  Object.keys(tabs).forEach(function (k, i, keys) {
    tabs[k].addEventListener("keydown", function (e) {
      var to = e.key === "ArrowRight" ? (i + 1) % keys.length : e.key === "ArrowLeft" ? (i + keys.length - 1) % keys.length :
        e.key === "Home" ? 0 : e.key === "End" ? keys.length - 1 : -1;
      if (to < 0) { return; }
      e.preventDefault();
      show(keys[to]);
      tabs[keys[to]].focus();
    });
  });

  // ---------- leaderboard ----------

  // the standings as this viewer last saw them, kept only in this browser
  function seenKey() { return "lo-tower-" + SEASON + "-" + myId; }

  function readSeen() {
    try { return JSON.parse(window.localStorage.getItem(seenKey())); } catch (e) { return null; }
  }

  function arriveBoard(body) {
    if (currentView !== "board" || !window.LO_FX || !window.LO_FX.moves) { return; }   // only what is really seen counts
    var changes = window.LO_FX.moves(readSeen(), boardRows);
    var trs = body.children;
    var step = trs.length > 1 ? trs[1].offsetTop - trs[0].offsetTop : 0;
    var still = window.LO_FX.reduced() || typeof body.animate !== "function";
    var now = {};
    boardRows.forEach(function (r, i) {
      now[r.o_user] = { pos: i + 1, total: r.o_total };
      var change = changes[r.o_user];
      if (!change) { return; }
      var tr = trs[i];
      var parts = [];
      if (change.isNew) { parts.push("New"); }
      if (change.places) { parts.push((change.places > 0 ? "\u25b2" : "\u25bc") + Math.abs(change.places)); }
      if (change.points) { parts.push((change.points > 0 ? "+" : "") + change.points + " pts"); }
      var badge = el("span", "mk-move" + (change.places > 0 ? " is-up" : change.places < 0 ? " is-down" : ""), parts.join(" "));
      tr.querySelector(".mk-player").insertBefore(badge, tr.querySelector(".mk-narrow"));
      if (still) { return; }
      // the cells move, not the row: some browsers ignore transforms on table rows
      var from = change.isNew ? { opacity: 0 } : { transform: "translateY(" + (change.places * step) + "px)" };
      Array.prototype.forEach.call(tr.children, function (td) {
        td.animate([from, { opacity: 1, transform: "none" }], { duration: 700, delay: 250, easing: "cubic-bezier(0.2, 0.8, 0.25, 1)", fill: "backwards" });
      });
      if (change.points) {
        var star = r.o_provisional ? " *" : "";
        window.LO_FX.count(tr.querySelector(".mk-total"), r.o_total - change.points, r.o_total,
          function (v) { return Math.round(v) + star; }, 900);
      }
    });
    try { window.localStorage.setItem(seenKey(), JSON.stringify(now)); } catch (e) { /* private mode: no memory, no harm */ }
  }

  // helmets are decoration: the table is complete without them
  function paintHelmets(body) {
    var P = window.LO_HELMET;
    if (!P) { return; }
    var draw = function (rows) {
      var looks = {};
      rows.forEach(function (p) { looks[p.user_id] = p.avatar; });
      Array.prototype.forEach.call(body.querySelectorAll(".mk-helmet"), function (n) {
        var user = n.getAttribute("data-user");
        n.innerHTML = P.avatarSvg(looks[user] || null, 32, user);
      });
    };
    Promise.resolve(client.from("player_xp").select("user_id, avatar"))
      .then(function (r) { draw(r.data || []); }, function () { draw([]); });
  }

  function loadBoard() {
    return client.rpc("fantasy_leaderboard", { p_season: SEASON }).then(function (result) {
      var body = byId("mk-board-body");
      body.textContent = "";
      if (result.error) { setMessage("error", errorText(result.error)); return null; }
      boardRows = result.data || [];
      rememberMyRank();
      byId("mk-board-empty").hidden = boardRows.length > 0;
      byId("mk-board-wrap").hidden = boardRows.length === 0;
      boardRows.forEach(function (r, i) {
        var mine = r.o_user === myId;
        var tr = el("tr", (i === 0 ? "is-leader" : "") + (mine ? " is-me" : ""));
        if (mine) { tr.setAttribute("aria-current", "true"); }
        var penalty = r.o_penalty > 0 ? "-" + r.o_penalty : "0";
        var gap = boardRows[0].o_total - r.o_total;
        tr.appendChild(el("td", "mk-pos", String(i + 1)));
        var player = el("td", "mk-player", r.o_name);
        var helmet = el("span", "mk-helmet");
        helmet.setAttribute("data-user", r.o_user);
        player.insertBefore(helmet, player.firstChild);
        if (mine) { player.appendChild(el("span", "mk-you", "You")); }
        // phones hide the two wide columns, so the same facts sit under the name there
        player.appendChild(el("small", "mk-narrow", r.o_events + (r.o_events === 1 ? " weekend" : " weekends") +
          (r.o_penalty > 0 ? ", penalty " + penalty : "")));
        tr.appendChild(player);
        tr.appendChild(el("td", "mk-total", r.o_total + (r.o_provisional ? " *" : "")));
        tr.appendChild(el("td", "mk-gap", i === 0 ? "Leader" : gap === 0 ? "Level" : "-" + gap));
        tr.appendChild(el("td", "mk-wide", String(r.o_events)));
        tr.appendChild(el("td", "mk-wide", penalty));
        body.appendChild(tr);
      });
      arriveBoard(body);
      paintHelmets(body);
      return boardRows;
    });
  }

  // ---------- weekends ----------

  var wEvent = byId("mk-w-event");
  var wPlayer = byId("mk-w-player");
  var myId = null;

  function loadWeekendPickers() {
    var pEvents = preview && preview.events && preview.events.length ? Promise.resolve(preview.events)
      : client.from("events").select("id, round, name").eq("season", SEASON).order("round", { ascending: true }).then(function (r) { return r.data || []; });
    return Promise.all([pEvents, loadBoard()]).then(function (res) {
      var events = res[0];
      var rows = res[1] || [];
      var keepEvent = wEvent.value;
      var keepPlayer = wPlayer.value;
      wEvent.textContent = "";
      events.forEach(function (e) {
        var o = document.createElement("option");
        o.value = e.id;
        o.textContent = "Round " + e.round + ": " + e.name;
        wEvent.appendChild(o);
      });
      wPlayer.textContent = "";
      var me = document.createElement("option");
      me.value = "";
      me.textContent = "Me";
      wPlayer.appendChild(me);
      rows.forEach(function (r) {
        if (r.o_user === myId) { return; }
        var o = document.createElement("option");
        o.value = r.o_user;
        o.textContent = r.o_name;
        wPlayer.appendChild(o);
      });
      if (keepEvent) { wEvent.value = keepEvent; }
      if (keepPlayer) { wPlayer.value = keepPlayer; }
      if (!keepEvent) {
        // the latest weekend that has any result, else the open one
        var pick = market && market.event ? market.event.id : (events.length ? events[0].id : "");
        if (pick) { wEvent.value = pick; }
      }
      loadBreakdown();
    });
  }

  function loadBreakdown() {
    var host = byId("mk-breakdown");
    host.textContent = "";
    if (!wEvent.value) { return; }
    var args = { p_event_id: wEvent.value };
    if (wPlayer.value) { args.p_user = wPlayer.value; }
    client.rpc("fantasy_event_breakdown", args).then(function (result) {
      host.textContent = "";
      if (result.error) { host.appendChild(el("p", "placeholder", errorText(result.error))); return; }
      renderBreakdown(host, result.data || {});
    });
  }
  wEvent.addEventListener("change", loadBreakdown);
  wPlayer.addEventListener("change", loadBreakdown);

  var TYPE_LABEL = { sprint: "Sprint", race: "Race" };

  function renderBreakdown(host, d) {
    if (!d.scored_sessions) {
      host.appendChild(el("p", "placeholder", "Nothing to show for this weekend yet: no approved result, or no team."));
      return;
    }
    var head = el("div", "mk-bd-head");
    head.appendChild(el("p", "mk-bd-total", String(d.total_points) + " points"));
    head.appendChild(el("p", "mk-bd-sub", d.base_points + " from results" +
      (d.penalty_points > 0 ? ", minus " + d.penalty_points + " for " + d.extra_transfers + " extra transfer(s)" : "") + "."));
    if (d.provisional) {
      head.appendChild(el("span", "mk-bd-flag", d.pole_pending ? "Provisional: pole not decided yet" : "Provisional: results missing"));
    }
    host.appendChild(head);

    var labels = d.labels || {};
    host.appendChild(el("p", "mk-bd-roster", "Team: " + ["d1", "d2", "d3"].map(function (s) { return labels[s] || "empty"; }).join(", ") +
      " and " + (labels.c || "no constructor") + "."));

    (d.sessions || []).forEach(function (s) {
      var box = el("section", "mk-bd-sess");
      var h = document.createElement("h2");
      h.appendChild(el("span", "", TYPE_LABEL[s.type] || s.type));
      h.appendChild(el("span", "", s.approved ? s.points + " pts" : "Waiting"));
      box.appendChild(h);
      if (s.approved) { box.appendChild(timingSheet(s, labels)); }
      host.appendChild(box);
    });
  }

  // the database sends finishing points; each value belongs to exactly one place
  var PLACE_POINTS = { race: [25, 18, 15, 12, 10, 8, 6, 4], sprint: [8, 7, 6, 5, 4, 3, 2, 1] };

  function timingSheet(s, labels) {
    var table = el("table", "mk-sheet");
    table.setAttribute("aria-label", (TYPE_LABEL[s.type] || s.type) + " timing sheet");
    function row(parent, cells, tag) {
      var tr = document.createElement("tr");
      cells.forEach(function (c, i) { tr.appendChild(el(i === 0 ? "th" : tag || "td", "", c)); });
      parent.appendChild(tr);
      return tr;
    }
    var head = document.createElement("thead");
    row(head, ["Pick", "Finish", "Pole", "FL", "Pts"], "th");
    table.appendChild(head);
    var body = document.createElement("tbody");
    (s.drivers || []).forEach(function (x) {
      var place = (PLACE_POINTS[s.type] || []).indexOf(x.position_pts) + 1;
      var tr = row(body, [labels[x.slot] || x.picked || "empty",
        !x.duplicate && place ? "P" + place : "\u2013",
        !x.duplicate && x.pole_pts ? "+" + x.pole_pts : "\u2013",
        !x.duplicate && x.fastest_lap_pts ? "+" + x.fastest_lap_pts : "\u2013",
        String(x.points)]);
      var note = x.duplicate ? "same driver twice, counts once" :
        x.effective && x.effective !== x.picked ? "replaced by a stand-in" : "";
      if (note) { tr.firstChild.appendChild(el("small", "", note)); }
    });
    var con = row(body, [(s.constructor && s.constructor.team) || "No constructor", "\u2013", "\u2013", "\u2013",
      String((s.constructor && s.constructor.points) || 0)]);
    con.className = "is-con";
    table.appendChild(body);
    return table;
  }

  // ---------- start ----------

  function tick() { if (market && !content.hidden) { refresh(); } }

  loadStats();
  client.auth.getSession().then(function (r) {
    var session = r.data && r.data.session;
    if (!session) {
      showGate("Sign in required", "Sign in on the Account page to use the Driver Market.");
      return null;
    }
    myId = session.user.id;
    return loadMarket(false).then(function () { if (market) { show("garage"); } });
  }).then(function () {
    if (timer === null) { timer = window.setInterval(tick, 30000); }
  }).catch(function (err) {
    showGate("Not available", errorText(err));
  });
})();
