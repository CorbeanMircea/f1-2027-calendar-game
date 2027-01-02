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

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) { n.className = cls; }
    if (text !== undefined) { n.textContent = text; }
    return n;
  }

  // the player's helmet, and a car painted in the same colours
  function helmet(r, avatar, size) {
    var n = el("span", "ov-helmet");
    if (window.LO_PROFILE) { n.innerHTML = window.LO_PROFILE.avatarSvg(avatar || null, size, r.user_id); }
    return n;
  }
  function car(r, avatar) {
    var P = window.LO_PROFILE, box = el("span", "ov-car");
    if (!P || !window.LO_CAR) { return box; }
    var node = window.LO_CAR.svg(null, { label: r.display_name + "'s car" });
    P.livery(node, avatar, r.user_id);
    box.appendChild(node);
    return box;
  }

  function split(r) {
    return r.prediction_points + " predict \u00b7 " + r.market_points + " market" + (r.provisional ? " *" : "");
  }

  // a player's helmet opens in 3D
  function opener(node, r, look) {
    node.addEventListener("click", function (e) {
      e.stopPropagation();
      if (!window.LO_SHOWCASE) { return; }
      window.LO_SHOWCASE.open({ userId: r.user_id, name: r.display_name, avatar: look.avatar, xp: look.xp,
        facts: [["Position", "P" + r.rank], ["Total", r.total_points], ["Predictions", r.prediction_points], ["Market", r.market_points]] });
    });
    return node;
  }
  function openButton(cls, label) {
    var b = el("button", "sh-open " + cls);
    b.type = "button";
    b.setAttribute("aria-label", "View " + label + "'s helmet");
    return b;
  }

  function render(rows, me, avatars, xp) {
    var leader = rows[0].total_points;
    var podium = el("ol", "ov-podium");
    rows.slice(0, 3).forEach(function (r, i) {
      var li = el("li", "ov-step ov-p" + (i + 1) + (r.user_id === me ? " is-me" : ""));
      li.appendChild(el("span", "ov-place", "P" + r.rank));
      var look = { avatar: avatars[r.user_id], xp: xp[r.user_id] };
      var view = openButton("sh-podium", r.display_name);
      var flat = helmet(r, look.avatar, i ? 72 : 96);
      view.appendChild(flat);
      li.appendChild(opener(view, r, look));
      if (window.LO_SHOWCASE) {
        // the flat helmet stays if this device cannot draw the 3D one
        window.LO_SHOWCASE.still(look.avatar, r.user_id).then(function (url) {
          var img = el("img", "sh-still");
          img.alt = "";
          img.src = url;
          view.replaceChild(img, flat);
        }, function () { /* keep the flat helmet */ });
      }
      li.appendChild(el("strong", "ov-name", r.display_name));
      li.appendChild(el("span", "ov-total", String(r.total_points)));
      li.appendChild(el("small", "", split(r)));
      li.appendChild(car(r, avatars[r.user_id]));
      podium.appendChild(li);
    });
    host.appendChild(podium);

    var grid = el("ol", "ov-grid");
    rows.forEach(function (r) {
      var li = el("li", "ov-row" + (r.rank === 1 ? " is-leader" : "") + (r.user_id === me ? " is-me" : ""));
      li.appendChild(el("span", "ov-pos", String(r.rank)));
      li.appendChild(car(r, avatars[r.user_id]));
      var who = el("span", "ov-who");
      var open = openButton("sh-name", r.display_name);
      open.appendChild(el("strong", "", r.display_name + (r.user_id === me ? " (you)" : "")));
      var look = { avatar: avatars[r.user_id], xp: xp[r.user_id] };
      who.appendChild(opener(open, r, look));
      opener(li, r, look);
      who.appendChild(el("small", "", split(r)));
      // yellow is the predictions share of his points, grey the market share
      var bar = el("span", "ov-bar");
      var sum = Math.max(0, r.prediction_points) + Math.max(0, r.market_points);
      if (sum) { bar.style.setProperty("--share", (100 * Math.max(0, r.prediction_points) / sum) + "%"); bar.classList.add("has-points"); }
      who.appendChild(bar);
      li.appendChild(who);
      var pts = el("span", "ov-pts", String(r.total_points));
      pts.appendChild(el("small", "", r.total_points === leader ? "Leader" : "-" + (leader - r.total_points)));
      li.appendChild(pts);
      grid.appendChild(li);
    });
    host.appendChild(grid);
  }

  function show() {
    client.auth.getSession().then(function (s) {
      var me = s.data && s.data.session && s.data.session.user.id;
      if (!me) { host.textContent = "Sign in on the Account page to see the standings."; return; }
      // helmets are decoration: the table still shows with the default ones if they cannot be read
      var looks = Promise.resolve(client.from("player_xp").select("user_id, avatar, xp"))
        .then(function (x) { return x.data || []; }, function () { return []; });
      return Promise.all([standings(client, 2027), looks]).then(function (all) {
        var res = all[0], avatars = {}, xp = {};
        all[1].forEach(function (p) { avatars[p.user_id] = p.avatar; xp[p.user_id] = p.xp; });
        host.textContent = "";
        if (res.error) { host.textContent = "The Championship is not available right now. Please reload the page."; return; }
        if (!res.data.length) { host.textContent = "No players yet."; return; }
        render(res.data, me, avatars, xp);
        if (res.data.some(function (r) { return r.provisional; })) {
          host.appendChild(el("p", "placeholder", "* A Market weekend is still provisional."));
        }
      });
    });
  }

  show();
  client.auth.onAuthStateChange(function () { window.setTimeout(show, 0); });
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible") { show(); } });
})();
