// Lights Out: the overall league table = prediction points (with season picks) + Driver Market points (after penalties).
// Read only, computed in the browser from the two existing leaderboards. No database change.
(function () {
  "use strict";

  // predictions: rows of the leaderboard view; market: rows of fantasy_leaderboard()
  function merge(predictions, market) {
    var by = {};
    function row(id, name) {
      by[id] = by[id] || { user_id: id, display_name: name, prediction_points: 0, market_points: 0,
        session_points: 0, bonus_points: 0, sessions_scored: 0, provisional: false };
      return by[id];
    }
    (predictions || []).forEach(function (p) {
      var r = row(p.user_id, p.display_name);
      r.prediction_points = Number(p.total_points) || 0;
      r.session_points = Number(p.session_points) || 0;
      r.bonus_points = Number(p.bonus_points) || 0;
      r.sessions_scored = Number(p.sessions_scored) || 0;
    });
    (market || []).forEach(function (m) {
      var r = row(m.o_user, m.o_name);
      r.market_points = Number(m.o_total) || 0;
      r.provisional = !!m.o_provisional;
    });
    var rows = Object.keys(by).map(function (id) {
      by[id].total_points = by[id].prediction_points + by[id].market_points;
      return by[id];
    }).sort(function (a, b) { return b.total_points - a.total_points || String(a.display_name).localeCompare(String(b.display_name)); });
    rows.forEach(function (r, i) { r.rank = i && rows[i - 1].total_points === r.total_points ? rows[i - 1].rank : i + 1; });
    return rows;
  }

  // the same { data, error } shape as a database query; a table with half the points would name the wrong leader
  function standings(client, season) {
    return Promise.all([
      client.from("leaderboard").select("user_id, display_name, total_points, session_points, bonus_points, sessions_scored").eq("season", season),
      client.rpc("fantasy_leaderboard", { p_season: season })
    ]).then(function (res) {
      var error = res[0].error || res[1].error;
      return error ? { data: null, error: error } : { data: merge(res[0].data, res[1].data), error: null };
    }, function (error) { return { data: null, error: error }; });
  }

  window.LO_OVERALL = { merge: merge, standings: standings };

  // ---------- the table on the Leaderboard page ----------
  if (typeof document === "undefined") { return; }
  var host = document.getElementById("overall");
  var cfg = window.APP_CONFIG || {};
  if (!host || !window.supabase || !cfg.SUPABASE_URL) { return; }
  var client = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_PUBLISHABLE_KEY);
  var picker = document.getElementById("season-select");

  function cell(tr, tag, text) { var n = document.createElement(tag); n.textContent = text; tr.appendChild(n); }

  function show() {
    client.auth.getSession().then(function (s) {
      var me = s.data && s.data.session && s.data.session.user.id;
      if (!me) { host.textContent = "Sign in on the Account page to see the standings."; return; }
      var season = Number(picker && picker.value) || 2027;
      return standings(client, season).then(function (res) {
        host.textContent = "";
        var note = document.createElement("p");
        note.className = "placeholder";
        host.appendChild(note);
        if (res.error) { note.textContent = "The overall table is not available right now. Please reload the page."; return; }
        if (!res.data.length) { note.textContent = "No points yet."; return; }
        note.textContent = "Predictions plus Driver Market. This table decides the league." +
          (res.data.some(function (r) { return r.provisional; }) ? " * means a Market weekend is still provisional." : "");
        var table = document.createElement("table");
        table.className = "ov-table";
        var head = document.createElement("tr");
        ["Pos", "Player", "Predict", "Market", "Total"].forEach(function (t) { cell(head, "th", t); });
        table.appendChild(head);
        res.data.forEach(function (r) {
          var tr = document.createElement("tr");
          if (r.user_id === me) { tr.className = "is-me"; }
          [String(r.rank), r.display_name, String(r.prediction_points), r.market_points + (r.provisional ? " *" : ""), String(r.total_points)]
            .forEach(function (t) { cell(tr, "td", t); });
          table.appendChild(tr);
        });
        host.appendChild(table);
      });
    });
  }

  show();
  client.auth.onAuthStateChange(function () { window.setTimeout(show, 0); });
  if (picker) { picker.addEventListener("change", show); }
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible") { show(); } });
})();
