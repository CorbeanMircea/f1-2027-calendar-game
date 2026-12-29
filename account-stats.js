// Lights Out: season statistics on the Account page.
// Reads the read-only views from migration 023 (player_season_stats, player_event_progress) and, for the league
// total and position, the leaderboard view (which includes the season picks bonus once a season result is approved).
// It wraps AccountProfile.render/clear so account.js and account-profile.js stay untouched.
(function () {
  "use strict";

  var card = document.getElementById("stats-card");
  var AP = window.AccountProfile;
  if (!card || !AP) { return; }

  var $ = function (id) { return document.getElementById(id); };
  var BATTLE_CAR_SCALE_X = 1.23;
  var BATTLE_CAR_LENGTH = 179 * BATTLE_CAR_SCALE_X;
  var BATTLE_GAP_UNITS_PER_POINT = 6;
  var BATTLE_MAX_OFFSET = 480 - BATTLE_CAR_LENGTH - 24;
  var BATTLE_CAR_ORIGIN = 7;
  var BATTLE_LOAD_GHOST_X = 248;
  var BATTLE_LOAD_YOU_X = 12;
  var els = {
    seasonWrap: $("stats-season-wrap"), season: $("stats-season"), state: $("stats-state"), body: $("stats-body"),
    points: $("st-points"), pointsSub: $("st-points-sub"), rank: $("st-rank"), rankSub: $("st-rank-sub"),
    acc: $("st-acc"), accSub: $("st-acc-sub"), chart: $("stats-chart"), legend: $("stats-legend"),
    types: $("stats-types"), grid: $("stats-grid"), rounds: $("stats-rounds"),
    battleVisual: $("bt-visual"), battleGraphic: $("bt-graphic"), battleGhostCar: $("bt-ghost-car"),
    battleYouCar: $("bt-you-car"), battleGapMarker: $("bt-gap-marker"),
    battleGapFill: $("bt-gap-fill"), battleGapStart: $("bt-gap-start"), battleGapDot: $("bt-gap-dot"),
    battleRivalLegend: $("bt-rival-legend"), battleRivalKey: $("bt-rival-key"),
    battleGap: $("bt-gap"), battleContext: $("bt-context"), battleScores: $("bt-scores"),
    battleYouPoints: $("bt-you-points"), battleRivalScoreName: $("bt-rival-score-name"),
    battleRivalPoints: $("bt-rival-points")
  };

  var state = { client: null, user: null, token: 0, season: null };
  var battleMotion = {
    frame: null,
    current: { ghostX: BATTLE_LOAD_GHOST_X, ghostY: 0, youX: BATTLE_LOAD_YOU_X, youY: 0 },
    initialized: false,
    relation: null,
    season: null,
    rivalId: null
  };

  // ---------- Helpers ----------

  function fmt(n) { return Number(n).toLocaleString("en-GB"); }

  function ordinal(n) {
    var s = ["th", "st", "nd", "rd"];
    var v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }

  function pct(v, whole) {
    if (v === null || v === undefined) { return "\u2013"; }
    var n = Number(v);
    return (whole ? String(Math.round(n)) : n.toFixed(1).replace(/\.0$/, "")) + "%";
  }

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; });
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) { n.className = cls; }
    if (text !== undefined) { n.textContent = text; }
    return n;
  }

  function showState(text) {
    els.state.textContent = text || "";
    els.state.hidden = !text;
  }

  function reducedMotion() {
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  function stopBattleAnimation() {
    if (battleMotion.frame !== null) {
      window.cancelAnimationFrame(battleMotion.frame);
      battleMotion.frame = null;
    }
    els.battleGraphic.removeAttribute("data-overtake");
  }

  function setBattleCarPositions(positions) {
    els.battleGhostCar.setAttribute("transform", "translate(" + positions.ghostX.toFixed(2) + " " + positions.ghostY.toFixed(2) +
      ") scale(" + BATTLE_CAR_SCALE_X + " 1) translate(-" + BATTLE_CAR_ORIGIN + " 0)");
    els.battleYouCar.setAttribute("transform", "translate(" + positions.youX.toFixed(2) + " " + positions.youY.toFixed(2) +
      ") scale(" + BATTLE_CAR_SCALE_X + " 1) translate(-" + BATTLE_CAR_ORIGIN + " 0)");
    battleMotion.current = positions;
  }

  function updateBattleGapPositions(positions) {
    var youCenter = positions.youX + BATTLE_CAR_LENGTH / 2;
    var ghostCenter = positions.ghostX + BATTLE_CAR_LENGTH / 2;
    var leftCenter = Math.min(youCenter, ghostCenter);
    var rightCenter = Math.max(youCenter, ghostCenter);
    var relation = Math.abs(positions.youX - positions.ghostX) < 0.1
      ? "tied"
      : positions.youX > positions.ghostX ? "leading" : "chasing";

    if (relation === "tied") { leftCenter -= 4; rightCenter += 4; }
    els.battleGraphic.setAttribute("data-state", relation);
    els.battleGapFill.setAttribute("d", "M" + leftCenter.toFixed(1) + " 151H" + rightCenter.toFixed(1));
    els.battleGapStart.setAttribute("cx", leftCenter.toFixed(1));
    els.battleGapDot.setAttribute("cx", rightCenter.toFixed(1));
  }

  function animateBattleCars(target, hasRival, passer) {
    stopBattleAnimation();
    var initial = !battleMotion.initialized;
    var from = battleMotion.current;
    var initialPasser = null;
    if (initial && hasRival) {
      var middle = (target.ghostX + target.youX) / 2;
      var spread = 28;
      if (target.youX > target.ghostX) {
        from = { ghostX: middle + spread, ghostY: 0, youX: middle - spread, youY: 0 };
        initialPasser = "you";
      } else if (target.youX < target.ghostX) {
        from = { ghostX: middle - spread, ghostY: 0, youX: middle + spread, youY: 0 };
        initialPasser = "rival";
      } else {
        from = { ghostX: middle - spread, ghostY: 0, youX: middle + spread, youY: 0 };
      }
    } else if (initial) {
      from = { ghostX: BATTLE_LOAD_GHOST_X, ghostY: 0, youX: BATTLE_LOAD_YOU_X, youY: 0 };
    }
    var animationPasser = passer || initialPasser;
    var moved = Math.abs(from.ghostX - target.ghostX) > 0.1 || Math.abs(from.youX - target.youX) > 0.1 ||
      Math.abs(from.ghostY - target.ghostY) > 0.1 || Math.abs(from.youY - target.youY) > 0.1;

    if (initial) {
      setBattleCarPositions(from);
      if (hasRival) { updateBattleGapPositions(from); }
    }
    if (reducedMotion() || (!initial && !moved && !animationPasser)) {
      setBattleCarPositions(target);
      if (hasRival) { updateBattleGapPositions(target); }
      battleMotion.initialized = true;
      return;
    }

    var duration = animationPasser ? 1300 : initial ? 900 : 700;
    var startTime = null;
    battleMotion.initialized = true;
    if (animationPasser) { els.battleGraphic.setAttribute("data-overtake", animationPasser); }

    function frame(time) {
      if (startTime === null) { startTime = time; }
      var progress = Math.min((time - startTime) / duration, 1);
      var eased = progress * progress * (3 - 2 * progress);
      var passLift = animationPasser ? -8 * Math.sin(Math.PI * progress) : 0;
      var positions = {
        ghostX: from.ghostX + (target.ghostX - from.ghostX) * eased,
        ghostY: from.ghostY + (target.ghostY - from.ghostY) * eased + (animationPasser === "rival" ? passLift : 0),
        youX: from.youX + (target.youX - from.youX) * eased,
        youY: from.youY + (target.youY - from.youY) * eased + (animationPasser === "you" ? passLift : 0)
      };
      setBattleCarPositions(positions);
      if (hasRival) { updateBattleGapPositions(positions); }
      if (progress < 1) {
        battleMotion.frame = window.requestAnimationFrame(frame);
      } else {
        setBattleCarPositions(target);
        if (hasRival) { updateBattleGapPositions(target); }
        battleMotion.frame = null;
        els.battleGraphic.removeAttribute("data-overtake");
      }
    }

    battleMotion.frame = window.requestAnimationFrame(frame);
  }

  function showBattleState(text) {
    stopBattleAnimation();
    battleMotion.relation = null;
    battleMotion.season = null;
    battleMotion.rivalId = null;
    els.battleVisual.hidden = true;
    els.battleRivalLegend.hidden = true;
    els.battleContext.hidden = true;
    els.battleScores.hidden = true;
    els.battleGapMarker.setAttribute("display", "none");
    els.battleGap.textContent = text;
    els.battleGap.setAttribute("aria-label", text);
  }

  function renderBattle(userId, league) {
    if (!Array.isArray(league)) {
      showBattleState("League standings are unavailable right now.");
      return;
    }
    var ranked = league.map(function (row) {
      return {
        userId: row.user_id,
        name: String(row.display_name || "League player"),
        points: Number(row.total_points)
      };
    }).filter(function (row) { return row.userId && isFinite(row.points); });
    ranked.sort(function (a, b) {
      return b.points - a.points || a.name.localeCompare(b.name);
    });

    var mine = null;
    ranked.forEach(function (row) { if (row.userId === userId) { mine = row; } });
    if (!mine) {
      showBattleState("Your league score isn't available for this season yet.");
      return;
    }

    var ahead = [];
    var tied = [];
    var behind = [];
    ranked.forEach(function (row) {
      if (row.userId === userId) { return; }
      if (row.points > mine.points) { ahead.push(row); }
      else if (row.points === mine.points) { tied.push(row); }
      else { behind.push(row); }
    });
    ahead.sort(function (a, b) { return a.points - b.points || a.name.localeCompare(b.name); });
    behind.sort(function (a, b) { return b.points - a.points || a.name.localeCompare(b.name); });
    var rival = ahead[0] || tied[0] || behind[0] || null;
    var gap = rival ? Math.abs(mine.points - rival.points) : 0;
    var youAhead = rival && mine.points > rival.points;
    var relation = !rival ? "waiting" : gap === 0 ? "tied" : youAhead ? "leading" : "chasing";
    var passer = null;
    if (battleMotion.initialized && battleMotion.season === state.season && rival &&
        battleMotion.rivalId === rival.userId) {
      if ((battleMotion.relation === "chasing" || battleMotion.relation === "tied") && relation === "leading") {
        passer = "you";
      } else if ((battleMotion.relation === "leading" || battleMotion.relation === "tied") && relation === "chasing") {
        passer = "rival";
      }
    }
    battleMotion.relation = relation;
    battleMotion.season = state.season;
    battleMotion.rivalId = rival ? rival.userId : null;

    els.battleVisual.hidden = false;
    els.battleRivalLegend.hidden = !rival;
    els.battleContext.hidden = !rival;
    els.battleScores.hidden = !rival;
    els.battleGraphic.setAttribute("data-state", relation);
    var target = {
      ghostX: battleMotion.current.ghostX,
      ghostY: 0,
      youX: (480 - BATTLE_CAR_LENGTH) / 2,
      youY: 0
    };
    if (rival) {
      var offset = Math.min(gap * BATTLE_GAP_UNITS_PER_POINT, BATTLE_MAX_OFFSET);
      var leftX = (480 - BATTLE_CAR_LENGTH - offset) / 2;
      var rightX = leftX + offset;
      target.ghostX = youAhead ? leftX : rightX;
      target.youX = youAhead ? rightX : leftX;
      target.youY = gap === 0 ? 2 : 0;
      els.battleGhostCar.removeAttribute("display");
      els.battleGapMarker.removeAttribute("display");
    } else {
      els.battleGhostCar.setAttribute("display", "none");
      els.battleGapMarker.setAttribute("display", "none");
    }
    animateBattleCars(target, !!rival, passer);
    els.battleRivalKey.textContent = rival ? rival.name : "No rival yet";
    if (!rival) {
      els.battleGap.textContent = "Waiting for a rival";
      els.battleGap.setAttribute("aria-label", "Waiting for another player to score.");
      return;
    }
    els.battleYouPoints.textContent = fmt(mine.points) + (mine.points === 1 ? " pt" : " pts");
    els.battleRivalScoreName.textContent = rival.name;
    els.battleRivalPoints.textContent = fmt(rival.points) + (rival.points === 1 ? " pt" : " pts");
    var mineRank = 1;
    var rivalRank = 1;
    ranked.forEach(function (row) {
      if (row.points > mine.points) { mineRank++; }
      if (row.points > rival.points) { rivalRank++; }
    });
    if (gap === 0) {
      els.battleContext.textContent = "You and " + rival.name + " are tied for " + ordinal(mineRank) + " place.";
    } else if (youAhead) {
      els.battleContext.textContent = "You're in " + ordinal(mineRank) + " place; " + rival.name + " is in " + ordinal(rivalRank) + ".";
    } else {
      els.battleContext.textContent = "Catch " + rival.name + " in " + ordinal(rivalRank) + " place.";
    }

    if (gap === 0) {
      els.battleGap.textContent = "Level";
      els.battleGap.setAttribute("aria-label", "You and " + rival.name + " are level on points.");
    } else {
      els.battleGap.textContent = fmt(gap) + (gap === 1 ? " pt" : " pts");
      els.battleGap.setAttribute("aria-label", "You are " + (youAhead ? "leading " : "chasing ") + rival.name +
        " by " + fmt(gap) + (gap === 1 ? " point." : " points."));
    }
  }

  // ---------- Chart (inline SVG, no libraries) ----------

  function niceStep(max) {
    var steps = [10, 25, 50, 100, 250, 500, 1000, 2500];
    for (var i = 0; i < steps.length; i++) { if (max / steps[i] <= 4) { return steps[i]; } }
    return 5000;
  }

  function drawChart(progress, uid) {
    var rounds = [];
    var names = {};
    var series = {};
    progress.forEach(function (r) {
      if (rounds.indexOf(r.round) === -1) { rounds.push(r.round); }
      names[r.round] = r.event_name;
      (series[r.user_id] = series[r.user_id] || {})[r.round] = r;
    });
    rounds.sort(function (a, b) { return a - b; });
    var n = rounds.length;
    if (n === 0) { return ""; }

    var max = 0;
    progress.forEach(function (r) { if (r.cumulative_points > max) { max = r.cumulative_points; } });
    var step = niceStep(Math.max(max, 1));
    var yMax = Math.max(step, Math.ceil(max / step) * step);

    var W = 480, H = 240, L = 44, R = 20, T = 20, B = 34;
    var pw = W - L - R, ph = H - T - B;
    function x(i) { return n === 1 ? L + pw / 2 : L + (i * pw) / (n - 1); }
    function y(v) { return T + ph - (v / yMax) * ph; }

    var out = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Points progression by round">';

    for (var t = 0; t <= yMax; t += step) {
      out += '<line class="ch-grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + y(t) + '" y2="' + y(t) + '"/>' +
        '<text class="ch-axis" x="' + (L - 8) + '" y="' + (y(t) + 4) + '" text-anchor="end">' + t + "</text>";
    }

    var every = n <= 8 ? 1 : Math.ceil(n / 8);
    rounds.forEach(function (rd, i) {
      if (i % every === 0 || i === n - 1) {
        out += '<text class="ch-axis" x="' + x(i) + '" y="' + (H - 10) + '" text-anchor="middle">R' + rd + "</text>";
      }
    });

    function pathFor(uidKey) {
      var d = "";
      var last = 0;
      rounds.forEach(function (rd, i) {
        var row = series[uidKey] && series[uidKey][rd];
        if (row) { last = row.cumulative_points; }
        d += (i === 0 ? "M" : "L") + x(i).toFixed(1) + " " + y(last).toFixed(1) + " ";
      });
      return d;
    }

    Object.keys(series).forEach(function (key) {
      if (key === uid) { return; }
      if (n > 1) { out += '<path class="ch-other" d="' + pathFor(key) + '"/>'; }
      else {
        var row = series[key][rounds[0]];
        if (row) { out += '<circle class="ch-dot-other" cx="' + x(0) + '" cy="' + y(row.cumulative_points) + '" r="3"/>'; }
      }
    });

    if (series[uid]) {
      if (n > 1) { out += '<path class="ch-me" d="' + pathFor(uid) + '"/>'; }
      rounds.forEach(function (rd, i) {
        var row = series[uid][rd];
        if (!row) { return; }
        out += '<circle class="ch-dot" cx="' + x(i) + '" cy="' + y(row.cumulative_points) + '" r="5"><title>' +
          esc("Round " + rd + " \u00b7 " + (names[rd] || "") + ": " + row.cumulative_points + " pts, " + ordinal(row.season_rank)) + "</title></circle>";
        if (i === n - 1) {
          out += '<text class="ch-value" x="' + x(i) + '" y="' + (y(row.cumulative_points) - 12) + '" text-anchor="' +
            (n > 1 ? "end" : "middle") + '">' + row.cumulative_points + "</text>";
        }
      });
    }
    return out + "</svg>";
  }

  // ---------- Render ----------

  // The league view: the player's total (with the season picks bonus), the bonus, and the position among players.
  // Falls back to session-only numbers when the leaderboard columns are not available.
  function leagueFor(mine, all, league) {
    var uid = mine.user_id;
    var mineLeague = null;
    (league || []).forEach(function (r) { if (r.user_id === uid) { mineLeague = r; } });
    var pool = mineLeague ? league : all;
    var total = mineLeague ? Number(mineLeague.total_points) : Number(mine.total_points);
    var bonus = mineLeague ? Number(mineLeague.bonus_points) || 0 : 0;
    var best = 0;
    var second = null;
    var ahead = 0;
    pool.forEach(function (p) {
      var pts = Number(p.total_points);
      if (pts > best) { best = pts; }
      if (pts > total) { ahead++; }
      if (p.user_id !== uid && (second === null || pts > second)) { second = pts; }
    });
    var market = mineLeague ? Number(mineLeague.market_points) || 0 : 0;
    return { market: market, total: total, bonus: bonus, rank: ahead + 1, count: pool.length, best: best, second: second };
  }

  function renderHero(mine, all, lg) {
    els.points.textContent = fmt(lg.total);
    els.pointsSub.textContent = fmt(mine.sessions_scored) + (mine.sessions_scored === 1 ? " session scored" : " sessions scored") +
      (lg.bonus > 0 ? " \u00b7 incl. " + fmt(lg.bonus) + " from season picks" : "") +
      (lg.market ? " \u00b7 incl. " + fmt(lg.market) + " from the Market" : "");

    els.rank.textContent = ordinal(lg.rank);
    els.rank.appendChild(el("span", "of", " of " + lg.count));
    if (lg.rank > 1) {
      els.rankSub.textContent = fmt(lg.best - lg.total) + " pts behind the leader";
    } else {
      els.rankSub.textContent = lg.second === null ? "" : (lg.total === lg.second ? "Level on points" : fmt(lg.total - lg.second) + " pts clear of 2nd");
    }

    els.acc.textContent = pct(mine.placed_accuracy, true);
    els.accSub.textContent = "Exact positions " + pct(mine.exact_accuracy, true);
  }

  function renderTypes(mine) {
    els.types.textContent = "";
    var defs = [
      { name: "Qualifying", note: "incl. sprint qualifying", pts: mine.points_qualifying, n: mine.sessions_qualifying, acc: mine.accuracy_qualifying },
      { name: "Race", note: "", pts: mine.points_race, n: mine.sessions_race, acc: mine.accuracy_race },
      { name: "Sprint", note: "", pts: mine.points_sprint, n: mine.sessions_sprint, acc: mine.accuracy_sprint }
    ];
    defs.forEach(function (d) {
      if (!d.n) { return; }
      var li = el("li");
      var row = el("div", "st-row");
      var left = el("div");
      left.appendChild(el("div", "st-name", d.name));
      left.appendChild(el("div", "st-meta", fmt(d.pts) + " pts \u00b7 " + d.n + (d.n === 1 ? " session" : " sessions") + (d.note ? " \u00b7 " + d.note : "")));
      row.appendChild(left);
      row.appendChild(el("div", "st-pct", pct(d.acc, true)));
      li.appendChild(row);
      var bar = el("div", "st-bar");
      var fill = el("span", "st-fill");
      fill.style.width = (d.acc === null || d.acc === undefined ? 0 : Math.max(0, Math.min(100, Number(d.acc)))) + "%";
      bar.appendChild(fill);
      li.appendChild(bar);
      els.types.appendChild(li);
    });
  }

  function renderGrid(mine) {
    els.grid.textContent = "";
    var items = [
      ["Best session", fmt(mine.best_session), "pts"],
      ["Average", mine.avg_points === null ? "\u2013" : Number(mine.avg_points).toFixed(1).replace(/\.0$/, ""), "pts"],
      ["Session wins", fmt(mine.session_wins), ""],
      ["Perfect orders", fmt(mine.perfect_orders), ""],
      ["Fastest laps called", fmt(mine.fastest_lap_hits), mine.sessions_race ? "of " + mine.sessions_race : ""],
      ["Points from DNF picks", fmt(mine.dnf_points), "pts"]
    ];
    items.forEach(function (it) {
      var box = el("div");
      box.appendChild(el("dt", "", it[0]));
      var dd = el("dd", "", it[1]);
      if (it[2]) { dd.appendChild(document.createTextNode(" ")); dd.appendChild(el("small", "", it[2])); }
      box.appendChild(dd);
      els.grid.appendChild(box);
    });
  }

  function renderRounds(progress, uid, lg) {
    els.rounds.textContent = "";
    progress.filter(function (r) { return r.user_id === uid; }).forEach(function (r) {
      var tr = el("tr");
      tr.appendChild(el("td", "", "R" + r.round));
      tr.appendChild(el("td", "", r.event_name));
      tr.appendChild(el("td", "", (r.event_points > 0 ? "+" : "") + r.event_points));
      tr.appendChild(el("td", "", fmt(r.cumulative_points)));
      tr.appendChild(el("td", "", ordinal(r.season_rank)));
      els.rounds.appendChild(tr);
    });
    if (lg.bonus > 0) {
      var tr2 = el("tr");
      tr2.appendChild(el("td", "", "Final"));
      tr2.appendChild(el("td", "", "Season picks"));
      tr2.appendChild(el("td", "", "+" + fmt(lg.bonus)));
      tr2.appendChild(el("td", "", fmt(lg.total - lg.market)));      // this table is predictions only
      tr2.appendChild(el("td", "", "\u2013"));
      els.rounds.appendChild(tr2);
    }
  }

  function renderSeason(token, rows, progress, league) {
    if (token !== state.token) { return; }
    var uid = state.user.id;
    renderBattle(uid, league);
    var mine = null;
    rows.forEach(function (r) { if (r.user_id === uid) { mine = r; } });
    if (!mine) {
      els.body.hidden = true;
      showState("No scored sessions in this season yet. Statistics appear after an admin approves a result.");
      return;
    }
    showState("");
    var lg = leagueFor(mine, rows, league);
    renderHero(mine, rows, lg);
    els.chart.innerHTML = drawChart(progress, uid);
    els.legend.innerHTML = '<span class="lg-me">You</span>' + (rows.length > 1 ? "<span>Other players</span>" : "");
    renderTypes(mine);
    renderGrid(mine);
    renderRounds(progress, uid, lg);
    els.body.hidden = false;
  }

  function failure(err) {
    console.error(err);
    var text = (err && (err.message || "")) + " " + (err && err.code || "");
    els.body.hidden = true;
    showBattleState("League battle is unavailable right now.");
    showState(/does not exist|schema cache|PGRST20[0-9]|42P01/i.test(text)
      ? "Statistics need the latest database update (023_player_stats.sql)."
      : "Could not load statistics. Please reload the page.");
  }

  // ---------- Loading ----------

  function loadSeason(season, token) {
    state.season = season;
    return Promise.all([
      state.client.from("player_season_stats").select("*").eq("season", season),
      state.client.from("player_event_progress")
        .select("season, round, event_name, user_id, event_points, cumulative_points, season_rank")
        .eq("season", season).order("round", { ascending: true }),
      // League totals incl. the season picks bonus (migration 028). If this fails the section shows session points only.
      window.LO_OVERALL.standings(state.client, season)
    ]).then(function (res) {
      if (token !== state.token) { return; }
      if (res[0].error || res[1].error) { return failure(res[0].error || res[1].error); }
      var stats = res[0].data || [];
      var league = res[2].data;       // overall totals; null when they could not be read, and the battle card says so
      if (res[2].error) { console.warn("Could not load the overall standings.", res[2].error); }
      renderSeason(token, stats, res[1].data || [], league);
    });
  }

  function start(client, user, quiet) {
    state.client = client;
    state.user = user;
    state.token++;
    var token = state.token;
    card.hidden = false;
    if (!quiet) {
      els.body.hidden = true;
      showBattleState("Loading your league battle...");
      showState("Loading statistics...");
    }

    client.from("player_season_stats").select("season").eq("user_id", user.id).order("season", { ascending: false })
      .then(function (res) {
        if (token !== state.token) { return; }
        if (res.error) { return failure(res.error); }
        var seasons = (res.data || []).map(function (r) { return r.season; });
        if (seasons.length === 0) {
          els.seasonWrap.hidden = true;
          showBattleState("League points appear after the first scored session.");
          showState("No scored sessions yet. Statistics appear after an admin approves a result.");
          return;
        }
        var chosen = seasons.indexOf(state.season) !== -1 ? state.season : seasons[0];
        els.season.textContent = "";
        seasons.forEach(function (s) {
          var o = document.createElement("option");
          o.value = String(s);
          o.textContent = String(s);
          if (s === chosen) { o.selected = true; }
          els.season.appendChild(o);
        });
        els.seasonWrap.hidden = seasons.length < 2;
        return loadSeason(chosen, token);
      }).catch(failure);
  }

  els.season.addEventListener("change", function () {
    if (!state.client || !state.user) { return; }
    state.token++;
    showState("Loading statistics...");
    els.body.hidden = true;
    loadSeason(parseInt(els.season.value, 10), state.token).catch(failure);
  });

  function clear() {
    state.token++;
    state.user = null;
    state.season = null;
    stopBattleAnimation();
    battleMotion.current = { ghostX: BATTLE_LOAD_GHOST_X, ghostY: 0, youX: BATTLE_LOAD_YOU_X, youY: 0 };
    battleMotion.initialized = false;
    battleMotion.relation = null;
    battleMotion.season = null;
    battleMotion.rivalId = null;
    card.hidden = true;
    els.body.hidden = true;
    els.chart.textContent = "";
    showBattleState("League points appear after the first scored session.");
  }

  // ---------- Hook into the existing profile card ----------

  var origRender = AP.render;
  var origClear = AP.clear;
  AP.render = function (client, user) {
    origRender.apply(AP, arguments);
    start(client, user);
  };
  AP.clear = function () {
    origClear.apply(AP, arguments);
    clear();
  };

  document.addEventListener("visibilitychange", function () {
    if (document.hidden || !state.client || !state.user) { return; }
    start(state.client, state.user, true);
  });
})();