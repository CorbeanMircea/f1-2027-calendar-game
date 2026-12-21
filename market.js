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
  var driverTiles = {};
  var conButtons = {};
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
      return loadPreview().then(function () { build(); refresh(); });
    });
  }

  // ---------- building the page (once per load, so focus is not lost while picking) ----------

  function isOpen() { return !!market && market.state === "open"; }

  function sortByPrice(list) {
    return list.slice().sort(function (a, b) {
      if (b.price_tenths !== a.price_tenths) { return b.price_tenths - a.price_tenths; }
      return String(a.name).localeCompare(String(b.name));
    });
  }

  function makeTile(a) {
    var tile = document.createElement("button");
    tile.type = "button";
    tile.className = "tile";
    tile.style.setProperty("--team", teamColor(a.team));
    var portrait = el("span", "tile-portrait");
    var all = window.LO_PORTRAITS || {};
    var photo = all[String(a.code || "").toLowerCase()] || null;
    function placeholder() { portrait.textContent = ""; portrait.innerHTML = SILHOUETTE; }
    if (photo) {
      var img = document.createElement("img");
      img.src = photo.src;
      img.alt = "";
      img.loading = "lazy";
      img.onerror = placeholder;
      portrait.appendChild(img);
    } else { placeholder(); }
    tile.appendChild(portrait);
    if (a.car_number) { tile.appendChild(el("span", "tile-number", String(a.car_number))); }
    var info = el("span", "tile-info");
    info.appendChild(el("span", "tile-code", a.code));
    info.appendChild(el("span", "tile-name", a.name));
    info.appendChild(el("span", "tile-team", a.team));
    info.appendChild(el("span", "mk-price", money(a.price_tenths)));
    tile.appendChild(info);
    tile.addEventListener("click", function () { toggle(a.asset_id); });
    return tile;
  }

  function makeConstructor(a) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "mk-con";
    b.style.setProperty("--team", teamColor(a.team));
    b.appendChild(el("span", "mk-con-name", a.name));
    b.appendChild(el("span", "mk-con-price", money(a.price_tenths)));
    b.addEventListener("click", function () { toggle(a.asset_id); });
    return b;
  }

  function build() {
    var drivers = byId("mk-drivers");
    var cons = byId("mk-cons");
    drivers.textContent = "";
    cons.textContent = "";
    driverTiles = {};
    conButtons = {};
    var list = market.assets || [];
    sortByPrice(list.filter(function (a) { return a.kind === "driver"; })).forEach(function (a) {
      driverTiles[a.asset_id] = makeTile(a);
      drivers.appendChild(driverTiles[a.asset_id]);
    });
    sortByPrice(list.filter(function (a) { return a.kind === "constructor"; })).forEach(function (a) {
      conButtons[a.asset_id] = makeConstructor(a);
      cons.appendChild(conButtons[a.asset_id]);
    });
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

  function toggle(id) {
    if (!isOpen() || busy) { return; }
    var a = assets[id];
    if (!a) { return; }
    var where = inTeam(id);
    if (where) {
      slots[where] = null;
    } else if (a.kind === "constructor") {
      slots.c = id;
    } else {
      var free = null;
      ["d1", "d2", "d3"].forEach(function (s) { if (!free && !slots[s]) { free = s; } });
      if (!free) { setMessage("error", "Your team already has three drivers. Remove one first."); return; }
      slots[free] = id;
    }
    setMessage("", "");
    refresh();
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
    byId("mk-spent").textContent = money(spent);
    byId("mk-of").textContent = "of " + money(budget);
    byId("mk-left").textContent = over ? "Over budget by " + money(-left) : money(left) + " left";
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

    // slots
    var host = byId("mk-slots");
    host.textContent = "";
    var labels = { d1: "Driver 1", d2: "Driver 2", d3: "Driver 3", c: "Constructor" };
    SLOTS.forEach(function (s) {
      var a = slots[s] ? assets[slots[s]] : null;
      var li = el("li", "mk-slot" + (a ? " is-filled" : ""));
      li.appendChild(el("span", "mk-slot-label", labels[s]));
      if (a) {
        li.style.setProperty("--team", teamColor(a.team));
        li.appendChild(el("span", "mk-slot-name", a.kind === "driver" ? a.code + " " + String(a.name).split(" ").slice(-1)[0] : a.name));
        li.appendChild(el("span", "mk-slot-price", money(a.price_tenths)));
        if (open) {
          var rm = el("button", "mk-slot-remove", "\u00d7");
          rm.type = "button";
          rm.setAttribute("aria-label", "Remove " + a.name);
          rm.addEventListener("click", function () { toggle(a.asset_id); });
          li.appendChild(rm);
        }
      } else {
        li.appendChild(el("span", "mk-slot-name", "Empty"));
      }
      host.appendChild(li);
    });

    // tiles
    var drivers = ["d1", "d2", "d3"].filter(function (s) { return slots[s]; }).length;
    var full = drivers >= 3;
    Object.keys(driverTiles).forEach(function (id) {
      var a = assets[id];
      var picked = !!inTeam(id);
      var unaffordable = !picked && a.price_tenths > left;
      var tile = driverTiles[id];
      tile.classList.toggle("is-selected", picked);
      tile.classList.toggle("is-unaffordable", unaffordable);
      tile.disabled = !open || busy || (!picked && (!a.selectable || full || unaffordable));
      tile.setAttribute("aria-pressed", picked ? "true" : "false");
      tile.title = !picked && unaffordable ? "Not enough budget left" : (!a.selectable && !picked ? "Not on the grid" : "");
    });
    Object.keys(conButtons).forEach(function (id) {
      var a = assets[id];
      var picked = slots.c === id;
      var swapLeft = left + (slots.c && assets[slots.c] ? assets[slots.c].price_tenths : 0);
      var unaffordable = !picked && a.price_tenths > swapLeft;
      var b = conButtons[id];
      b.classList.toggle("is-selected", picked);
      b.classList.toggle("is-unaffordable", unaffordable);
      b.disabled = !open || busy || (!picked && unaffordable);
      b.setAttribute("aria-pressed", picked ? "true" : "false");
    });
    var dc = byId("mk-dcount");
    dc.textContent = drivers + " / 3";
    dc.classList.toggle("done", drivers === 3);
    var cc = byId("mk-ccount");
    cc.textContent = (slots.c ? 1 : 0) + " / 1";
    cc.classList.toggle("done", !!slots.c);

    // status line and save button
    var changed = !sameSlots(slots, saved);
    var statusEl = byId("mk-status");
    var saveBtn = byId("mk-save");
    var kind = "", text = "";
    if (!open) { kind = "locked"; text = "Market closed"; }
    else if (over) { kind = "locked"; text = "Over budget"; }
    else if (changed) { kind = "ready"; text = "Unsaved changes"; }
    else if (SLOTS.some(function (s) { return saved[s]; })) { kind = "saved"; text = "Saved"; }
    else { kind = "ready"; text = "Pick your team"; }
    statusEl.setAttribute("data-kind", kind);
    statusEl.textContent = text;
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

  function garageTile(a, label) {
    var tile = makeTile(a);
    var clone = tile.cloneNode(true);       // no click handler: the garage only shows the team
    clone.tabIndex = -1;
    clone.setAttribute("aria-label", label + ": " + a.name + ", " + money(a.price_tenths));
    return clone;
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

  byId("mk-go-market").addEventListener("click", function () { show("market"); });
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
    });
    byId("mk-banner").hidden = !(view === "garage" || view === "market") || !market;
    setMessage("", "");
    if (view === "garage") { loadSeasonStats(); if (window.LO_GARAGE) { window.LO_GARAGE.enter(); } }
    if (view === "board") { loadBoard(); }
    if (view === "weekend") { loadWeekendPickers(); }
  }
  Object.keys(tabs).forEach(function (k) { tabs[k].addEventListener("click", function () { show(k); }); });

  // ---------- leaderboard ----------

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
        var tr = document.createElement("tr");
        tr.appendChild(el("td", "", String(i + 1)));
        tr.appendChild(el("td", "", r.o_name));
        tr.appendChild(el("td", "", r.o_total + (r.o_provisional ? " *" : "")));
        tr.appendChild(el("td", "", String(r.o_events)));
        tr.appendChild(el("td", "", r.o_penalty > 0 ? "-" + r.o_penalty : "0"));
        body.appendChild(tr);
      });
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
      var h = document.createElement("h4");
      h.appendChild(el("span", "", TYPE_LABEL[s.type] || s.type));
      h.appendChild(el("span", "", s.approved ? String(s.points) : "waiting"));
      box.appendChild(h);
      if (s.approved) {
        (s.drivers || []).forEach(function (x) {
          var row = el("div", "mk-bd-row");
          var left = el("span", "");
          var name = (labels[x.slot] || x.picked);
          if (x.effective && x.effective !== x.picked) { name += " (replaced by a stand-in)"; }
          left.appendChild(document.createTextNode(name));
          var parts = [];
          if (x.duplicate) { parts.push("same driver twice, counts once"); }
          else {
            parts.push("position " + (x.position_pts || 0));
            if (x.fastest_lap_pts) { parts.push("fastest lap " + x.fastest_lap_pts); }
            if (x.pole_pts) { parts.push("pole " + x.pole_pts); }
          }
          left.appendChild(el("div", "mk-bd-parts", parts.join(", ")));
          row.appendChild(left);
          row.appendChild(el("b", "", String(x.points)));
          box.appendChild(row);
        });
        var con = el("div", "mk-bd-row");
        con.appendChild(el("span", "", "Constructor " + ((s.constructor && s.constructor.team) || "")));
        con.appendChild(el("b", "", String((s.constructor && s.constructor.points) || 0)));
        box.appendChild(con);
      }
      host.appendChild(box);
    });
  }

  // ---------- start ----------

  function tick() { if (market && !content.hidden) { refresh(); } }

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
