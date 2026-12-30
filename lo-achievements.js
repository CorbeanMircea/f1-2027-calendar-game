// Lights Out: achievement badges and definitions. Pure functions, no network calls.
// Used by the badge sheet (badges.html) now and by the Account page achievements section later.
// The levels and targets below are for display on the badge sheet only: the database view
// player_achievements (migration 024) is the source of truth for progress, level and step.
(function (root) {
  "use strict";

  var C = { white: "#f3f3f0", yellow: "#ffd400", ink: "#0d0e10", plate: "#1b1e24", red: "#e0262c", secret: "#c5a3ff", line: "#4a505a" };
  var STEP_LABEL = ["I", "II", "III", "IV"];

  // ---------- Geometry helpers (all shapes are plain path data) ----------

  function n(v) { return Math.round(v * 100) / 100; }
  function rad(a) { return (a * Math.PI) / 180; }
  function polyD(pts) { return "M" + pts.map(function (p) { return n(p[0]) + " " + n(p[1]); }).join("L") + "Z"; }
  function rectD(x, y, w, h) { return polyD([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]); }
  function circleD(cx, cy, r) {
    return "M" + n(cx - r) + " " + n(cy) + "a" + n(r) + " " + n(r) + " 0 1 0 " + n(2 * r) + " 0a" + n(r) + " " + n(r) + " 0 1 0 " + n(-2 * r) + " 0Z";
  }
  function ringD(cx, cy, r, w) { return circleD(cx, cy, r) + circleD(cx, cy, r - w); }
  function barD(x1, y1, x2, y2, w) {
    var dx = x2 - x1, dy = y2 - y1, len = Math.sqrt(dx * dx + dy * dy);
    var nx = (-dy / len) * (w / 2), ny = (dx / len) * (w / 2);
    return polyD([[x1 + nx, y1 + ny], [x2 + nx, y2 + ny], [x2 - nx, y2 - ny], [x1 - nx, y1 - ny]]);
  }
  function octD(cx, cy, s, cut) {
    var h = s / 2, x = cx - h, y = cy - h;
    return polyD([[x + cut, y], [x + s - cut, y], [x + s, y + cut], [x + s, y + s - cut], [x + s - cut, y + s], [x + cut, y + s], [x, y + s - cut], [x, y + cut]]);
  }
  function pt(cx, cy, r, a) { return [cx + r * Math.cos(rad(a)), cy - r * Math.sin(rad(a))]; }
  // Annular sector between radii r1 and r2, angles in degrees (0 = right, 90 = up).
  function sectorD(cx, cy, r1, r2, a1, a2) {
    var p1 = pt(cx, cy, r2, a1), p2 = pt(cx, cy, r2, a2), p3 = pt(cx, cy, r1, a2), p4 = pt(cx, cy, r1, a1);
    var large = Math.abs(a1 - a2) > 180 ? 1 : 0;
    var sw = a2 < a1 ? 1 : 0;
    return "M" + n(p1[0]) + " " + n(p1[1]) + "A" + r2 + " " + r2 + " 0 " + large + " " + sw + " " + n(p2[0]) + " " + n(p2[1]) +
      "L" + n(p3[0]) + " " + n(p3[1]) + "A" + r1 + " " + r1 + " 0 " + large + " " + (1 - sw) + " " + n(p4[0]) + " " + n(p4[1]) + "Z";
  }

  // ---------- Painting ----------
  // c = { step: 1..4, locked: bool }. Roles: main, accent, red, dark, dim.
  // Step I and II are white on charcoal, step III adds yellow details, step IV is yellow on black.
  // A locked badge is outline only.

  function col(c, role) {
    var s = c.step;
    if (c.special) {
      if (role === "main") { return s === 4 ? C.secret : C.white; }
      if (role === "accent") { return C.secret; }
      if (role === "red") { return C.red; }      // red still means something went wrong
      if (role === "dark") { return s === 4 ? C.ink : C.plate; }
    }
    if (role === "main") { return s === 4 ? C.yellow : C.white; }
    if (role === "accent") { return s === 3 ? C.yellow : C.white; }
    if (role === "red") { return s >= 3 ? C.red : C.white; }
    if (role === "dark") { return s === 4 ? C.ink : C.plate; }
    return C.white;
  }

  function sh(c, d, role) {
    if (c.locked) { return role === "dark" ? "" : '<path d="' + d + '" fill="none" stroke="' + C.line + '" stroke-width="1"/>'; }
    if (role === "dim") { return '<path d="' + d + '" fill="none" stroke="' + C.line + '" stroke-width="1"/>'; }
    return '<path d="' + d + '" fill="' + col(c, role) + '" fill-rule="evenodd"/>';
  }

  function ln(c, d, role, w) {
    return '<path d="' + d + '" fill="none" stroke="' + (c.locked ? C.line : col(c, role)) + '" stroke-width="' + (c.locked ? 1 : w) +
      '" stroke-linejoin="round"/>';
  }

  // ---------- Emblems (drawn in a 40 x 40 box) ----------

  function flagCells(c, x0, y0, cols, rows, size, amp, role) {
    var out = "";
    for (var i = 0; i < cols; i++) {
      for (var r = 0; r < rows; r++) {
        if ((i + r) % 2 === 0 && (amp > 0 || i + r < cols + rows - 3)) { out += sh(c, rectD(x0 + i * size, y0 + r * size, size, size), role); }
      }
    }
    return out;
  }

  var ONE = [[5, 0], [14, 0], [14, 28], [18, 28], [18, 32], [3, 32], [3, 28], [7, 28], [7, 9], [0, 12], [0, 6]];

  var SEG = { 0: "abcdef", 1: "bc", 2: "abdeg", 3: "abcdg", 4: "bcfg", 5: "acdfg", 6: "acdefg", 7: "abc", 8: "abcdefg", 9: "abcdfg" };

  function digit(c, ch, x, y, w, h, t) {
    var m = SEG[ch], out = "", mid = (h - t) / 2;
    function on(s) { return m.indexOf(s) !== -1; }
    if (on("a")) { out += sh(c, rectD(x, y, w, t), "main"); }
    if (on("g")) { out += sh(c, rectD(x, y + mid, w, t), "main"); }
    if (on("d")) { out += sh(c, rectD(x, y + h - t, w, t), "main"); }
    [["f", "e", x], ["b", "c", x + w - t]].forEach(function (side) {
      var up = on(side[0]), low = on(side[1]), sx = side[2];
      var top = on("a") ? y + t - 0.3 : y;
      var bot = on("d") ? y + h - t + 0.3 : y + h;
      if (up && low && !on("g")) {
        out += sh(c, rectD(sx, top, t, bot - top), "main");
        return;
      }
      if (up) {
        var end = on("g") ? y + mid + 0.3 : y + mid + t;
        out += sh(c, rectD(sx, top, t, end - top), "main");
      }
      if (low) {
        var start = on("g") ? y + mid + t - 0.3 : y + mid;
        out += sh(c, rectD(sx, start, t, bot - start), "main");
      }
    });
    return out;
  }

  var EMBLEM = {
    session_winner: function (c) {
      if (c.step < 4 || c.locked) {
        return sh(c, rectD(5, 2, 3, 36), "accent") + flagCells(c, 8, 3, 5, 4, 5, 0, "main");
      }
      var u = sh(c, rectD(18.8, 3, 2.4, 36), "accent") + flagCells(c, 21, 3, 4, 3, 3.5, 1, "main");
      return '<g transform="rotate(16 20 21)">' + u + '</g><g transform="translate(40 0) scale(-1 1) rotate(16 20 21)">' + u + "</g>";
    },

    weekend_double: function (c) {
      var d = polyD(ONE);
      var back = '<g transform="translate(15.5 0)">' + sh(c, d, "accent") + "</g>";
      var front = '<g transform="translate(6.5 5)">' +
        (c.locked ? "" : '<path d="' + d + '" fill="' + col(c, "dark") + '" stroke="' + col(c, "dark") + '" stroke-width="3"/>') +
        sh(c, d, "main") + "</g>";
      return back + front;
    },

    perfect_order: function (c) {
      var out = sh(c, rectD(2, 1, 1.4, 38), "main") + sh(c, rectD(36.6, 1, 1.4, 38), "main");
      for (var i = 0; i < 4; i++) {
        var y = 3 + i * 8.8;
        out += sh(c, rectD(7, y, 12, 6), i === 0 ? "accent" : "main");
        out += sh(c, rectD(21, y + 4.4, 12, 6), "main");
      }
      return out;
    },

    sharp_eye: function (c) {
      var out = "";
      function bracket(x, y, sx, sy) {
        var p = [[0, 0], [9, 0], [9, 2.5], [2.5, 2.5], [2.5, 9], [0, 9]].map(function (q) { return [x + q[0] * sx, y + q[1] * sy]; });
        return sh(c, polyD(p), "main");
      }
      out += bracket(4, 2, 1, 1) + bracket(36, 2, -1, 1) + bracket(4, 26, 1, -1) + bracket(36, 26, -1, -1);
      out += sh(c, circleD(20, 14, 3.5), "accent");
      if (c.step >= 2) { out += sh(c, ringD(20, 14, 8, 1.2), "main"); }
      for (var i = 0; i < 4; i++) { out += sh(c, rectD(2.5 + i * 10, 31, 5, 6), i % 2 === 0 ? "red" : "main"); }
      return out;
    },

    fastest_lap_caller: function (c) {
      var cx = 20, cy = 25, out = "";
      for (var i = 0; i < 9; i++) {
        var a = 210 - i * 30;
        var p1 = pt(cx, cy, 11, a), p2 = pt(cx, cy, 17, a);
        out += sh(c, barD(p1[0], p1[1], p2[0], p2[1], 2.6), i >= 7 ? "red" : "main");
      }
      if (c.step >= 2) { out += sh(c, sectorD(cx, cy, 19.2, 20.2, 210, -30), "main"); }
      var tip = pt(cx, cy, 13.5, 62);
      out += sh(c, barD(cx, cy, tip[0], tip[1], 2.6), "accent");
      out += sh(c, circleD(cx, cy, 3.2), "accent");
      return out;
    },

    dnf_oracle: function (c) {
      var out = sh(c, ringD(20, 20, 16, 3.5), "main") + sh(c, ringD(20, 20, 9.5, 1.3), "main");
      for (var i = 0; i < 5; i++) {
        var p = pt(20, 20, 5.2, 90 + i * 72);
        out += sh(c, circleD(p[0], p[1], 1.6), "main");
      }
      out += sh(c, circleD(20, 20, 1.2), "accent");
      out += sh(c, barD(4, 35, 36, 5, 7), "dark");
      out += sh(c, barD(4, 35, 36, 5, 3.2), "red");
      return out;
    },

    big_weekend: function (c) {
      var out = "";
      out += sh(c, polyD([[3, 20], [10.5, 20], [13.5, 23], [13.5, 34], [3, 34]]), "main");
      out += sh(c, polyD([[14.5, 8], [22.5, 8], [25.5, 11], [25.5, 34], [14.5, 34]]), "main");
      out += sh(c, polyD([[26.5, 25], [34, 25], [37, 28], [37, 34], [26.5, 34]]), "main");
      out += sh(c, rectD(14.5, 8, 8, 3), "accent");
      for (var i = 0; i < 10; i += 2) { out += sh(c, rectD(i * 4, 36, 4, 4), "main"); }
      return out;
    },

    season_points: function (c) {
      var filled = [6, 12, 18, 24][c.locked ? 0 : c.step - 1], out = "";
      for (var i = 0; i < 24; i++) {
        var a1 = 90 - i * 15 - 1.25;
        out += sh(c, sectorD(20, 20, 12.5, 18, a1, a1 - 12.5), i < filled ? "main" : "dim");
      }
      out += sh(c, rectD(15.75, 15.75, 4.5, 4.5), "accent") + sh(c, rectD(20.25, 20.25, 4.5, 4.5), "accent");
      return out;
    },

    regular: function (c) {
      var text = ["10", "30", "60", "120"][c.locked ? 0 : c.step - 1], out = "";
      var three = text.length === 3;
      var w = three ? 10.5 : 14, t = three ? 3 : 3.6, gapX = three ? 3 : 4;
      var total = text.length * w + (text.length - 1) * gapX;
      var x0 = (40 - total) / 2;
      for (var i = 0; i < text.length; i++) { out += digit(c, text.charAt(i), x0 + i * (w + gapX), 5, w, 26, t); }
      out += sh(c, rectD(4, 34, 32, 2.4), "accent");
      return out;
    },

    ever_present: function (c) {
      var out = ln(c, "M6 31V13Q6 7 12 7H30Q35 7 35 12Q35 17 30 17H21Q17 17 17 21Q17 25 21 25H32Q37 25 37 30Q37 34 33 34H10Q6 34 6 31Z", "main", 3.4);
      out += sh(c, barD(24, 30, 24, 38, 2.6), "accent");
      return out;
    },

    leader: function (c) {
      var out = sh(c, rectD(0, 2, 1.6, 34), "main");
      out += sh(c, polyD([[3, 4], [38, 4], [33.5, 12.5], [3, 12.5]]), "accent");
      out += sh(c, polyD([[3, 15], [30, 15], [25.5, 23.5], [3, 23.5]]), "main");
      out += sh(c, polyD([[3, 26], [22, 26], [17.5, 34.5], [3, 34.5]]), "main");
      return out;
    },

    comeback: function (c) {
      var d = "M2 18L20 2L38 18V24L20 8L2 24Z";
      return sh(c, d, "accent") + '<g transform="translate(0 12)">' + sh(c, d, "main") + "</g>";
    },

    title_caller: function (c) {
      // A pit-board 1 inside two branches of angled leaves. More leaves at each step.
      var n = [4, 4, 5, 6][c.locked ? 0 : c.step - 1], out = "";
      function leaf(angle, tilt) {
        var p = pt(20, 21, 15.5, angle);
        var t = rad(angle + 90 + tilt);
        var dx = Math.cos(t) * 3.7, dy = -Math.sin(t) * 3.7;
        return sh(c, barD(p[0] - dx, p[1] - dy, p[0] + dx, p[1] + dy, 2.8), "main");
      }
      for (var k = 0; k < n; k++) {
        var a = 252 - k * (112 / (n - 1));
        out += leaf(a, 32) + leaf(180 - a, -32);
      }
      out += '<g transform="translate(13.3 8.5) scale(0.72)">' + sh(c, polyD(ONE), "accent") + "</g>";
      return out;
    },

    sharp_shooter: function (c) {
      var out = "";
      out += sh(c, octD(20, 20, 36, 8) + octD(20, 20, 30, 6.5), "main");
      out += sh(c, octD(20, 20, 24, 5.5) + octD(20, 20, 18, 4), "main");
      out += sh(c, octD(20, 20, 10, 3), "accent");
      return out;
    }
  };

  // ---------- Plate and badge ----------

  var PLATE = "M14 2H62V58L50 70H2V14Z";
  var KEY = "M15.7 6H58V56.3L48.3 66H6V15.7Z";

  function plate(c) {
    var s = c.step, out = "";
    if (c.locked) { return '<path d="' + PLATE + '" fill="none" stroke="' + C.line + '" stroke-width="1.5"/>'; }
    if (c.special) {
      out += '<path d="' + PLATE + '" fill="#1a1622"/>';
      out += '<path d="M14 2H62V11H5Z" fill="' + C.secret + '"/>';
      for (var secretRow = 0; secretRow < 2; secretRow++) {
        for (var secretCell = 0; secretCell < 3; secretCell++) {
          if ((secretRow + secretCell) % 2 === 0) {
            out += '<rect x="' + (48.5 + secretCell * 4.5) + '" y="' + (2 + secretRow * 4.5) + '" width="4.5" height="4.5" fill="' + C.ink + '"/>';
          }
        }
      }
      out += '<path d="' + PLATE + '" fill="none" stroke="' + C.secret + '" stroke-width="1.8"/>';
      out += '<path d="' + KEY + '" fill="none" stroke="' + C.secret + '" stroke-width="1"/>';
      for (var secretMark = 0; secretMark < s; secretMark++) {
        out += '<rect x="' + (25 + secretMark * 5) + '" y="61.5" width="3" height="3" fill="' + C.secret + '"/>';
      }
      return out;
    }
    var edge = s === 4 ? C.yellow : C.white;
    if (s === 4) { out += '<rect x="0" y="31" width="4" height="10" fill="' + C.yellow + '"/><rect x="60" y="31" width="4" height="10" fill="' + C.yellow + '"/>'; }
    out += '<path d="' + PLATE + '" fill="' + (s === 4 ? C.ink : C.plate) + '"/>';
    if (s === 3) {
      out += '<path d="M14 2H62V11H5Z" fill="' + C.yellow + '"/>';
      for (var r = 0; r < 2; r++) {
        for (var k = 0; k < 3; k++) {
          if ((r + k) % 2 === 0) { out += '<rect x="' + (48.5 + k * 4.5) + '" y="' + (2 + r * 4.5) + '" width="4.5" height="4.5" fill="' + C.ink + '"/>'; }
        }
      }
    }
    if (s === 4) {
      for (var i = 0; i < 5; i++) { out += '<rect x="' + (17 + i * 7) + '" y="6.5" width="4.5" height="4.5" fill="' + C.red + '"/>'; }
    }
    out += '<path d="' + PLATE + '" fill="none" stroke="' + edge + '" stroke-width="' + (s === 4 ? 2 : 1.5) + '"/>';
    if (s >= 2) { out += '<path d="' + KEY + '" fill="none" stroke="' + edge + '" stroke-width="' + (s === 4 ? 1 : 0.75) + '"/>'; }
    if (s === 2 || s === 3) {
      out += '<rect x="55" y="6" width="3" height="3" fill="' + C.white + '"/><rect x="6" y="63" width="3" height="3" fill="' + C.white + '"/>';
    }
    // Step marks: one small square for each step reached.
    var total = s * 3 + (s - 1) * 2, x = 32 - total / 2;
    for (var j = 0; j < s; j++) { out += '<rect x="' + (x + j * 5) + '" y="61.5" width="3" height="3" fill="' + (s === 4 ? C.yellow : C.white) + '"/>'; }
    return out;
  }

  function badgeSvg(key, step, locked, size) {
    var emblem = EMBLEM[key];
    if (!emblem) { return ""; }
    var s = Math.max(1, Math.min(4, step | 0 || 1));
    var def = BY_KEY[key];
    var c = { step: locked ? 1 : s, locked: !!locked, special: !!(def && def.hidden) };
    var w = size || 64;
    var label = (def ? def.name : key) + (locked ? ", locked" : ", step " + STEP_LABEL[s - 1]);
    return '<svg class="ach-badge" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 72" width="' + w + '" height="' + Math.round(w * 72 / 64) +
      '" role="img" aria-label="' + label + '">' + plate(c) + '<g transform="translate(11 19)">' + emblem(c) + "</g></svg>";
  }

  // ---------- Definitions (order matches the database view) ----------
  // tiers: [target, badge step] for each level.

  var DEFS = [
    { key: "session_winner", name: "Session Winner", text: "Win a session. Top score with at least two players scoring; ties share the win.", unit: "wins",
      tiers: [[1, 1], [5, 2], [15, 3], [40, 4]] },
    { key: "weekend_double", name: "Weekend Double", text: "Win both qualifying and the race of the same weekend.", unit: "weekends",
      tiers: [[1, 2], [3, 3], [8, 4]] },
    { key: "perfect_order", name: "Perfect Order", text: "Every slot exactly right: 8 in a race or sprint top 8, 10 in a Q3 order.", unit: "perfect orders",
      tiers: [[1, 3], [3, 4]] },
    { key: "sharp_eye", name: "Sharp Eye", text: "Most exact positions in one race or sprint top 8.", unit: "exact positions",
      tiers: [[3, 2], [5, 3], [7, 4]] },
    { key: "fastest_lap_caller", name: "Fastest Lap Caller", text: "Call the fastest lap of a race.", unit: "fastest laps",
      tiers: [[1, 1], [5, 2], [10, 3], [20, 4]] },
    { key: "dnf_oracle", name: "DNF Oracle", text: "Points from your DNF driver picks in a single race.", unit: "points",
      tiers: [[8, 2], [16, 3], [24, 4]] },
    { key: "big_weekend", name: "Big Weekend", text: "Qualifying plus race points in a single weekend.", unit: "points",
      tiers: [[50, 2], [80, 3], [110, 4]] },
    { key: "season_points", name: "Season Points", text: "Prediction and Market points in one season.", unit: "points",
      tiers: [[500, 1], [1000, 2], [2000, 3], [3000, 4]] },
    { key: "regular", name: "Regular", text: "Sessions scored, all seasons.", unit: "sessions",
      tiers: [[10, 1], [30, 2], [60, 3], [120, 4]] },
    { key: "ever_present", name: "Ever-present", text: "Longest run of consecutive approved sessions you scored in, within one season.", unit: "sessions in a row",
      tiers: [[10, 2], [20, 3], [40, 4]] },
    { key: "leader", name: "Leader", text: "Rounds spent first in the Championship.", unit: "rounds",
      tiers: [[1, 2], [5, 3], [12, 4]] },
    { key: "comeback", name: "Comeback", text: "Rounds where you gained two or more places in the standings.", unit: "rounds",
      tiers: [[1, 2], [3, 3], [6, 4]] },
    { key: "sharp_shooter", name: "Sharp Shooter", text: "Sessions with at least 85% of your predicted slots right.", unit: "sessions",
      tiers: [[1, 2], [5, 3], [15, 4]] },
    { key: "title_caller", name: "Title Caller", text: "Your Drivers' or Constructors' champion pick finished 1st. Each correct call counts once; calls add up over seasons.", unit: "champions called",
      tiers: [[1, 2], [2, 3], [4, 4]] },
    { key: "market_points", name: "Market Points", text: "Driver Market points in one season.", unit: "points",
      tiers: [[250, 1], [500, 2], [1000, 3], [1500, 4]] },
    { key: "big_haul", name: "Big Haul", text: "Your best single Market weekend.", unit: "points",
      tiers: [[60, 2], [90, 3], [120, 4]] },
    { key: "top_market", name: "Top of the Market", text: "Weekends with the highest Market score.", unit: "weekends",
      tiers: [[1, 2], [5, 3], [12, 4]] },
    { key: "loyal_manager", name: "Loyal Manager", text: "Weekends entered with a full team.", unit: "weekends",
      tiers: [[1, 1], [5, 2], [12, 3], [24, 4]] }
  ];

  // Hidden badges (migration 044): shown only once earned, so they are not listed in DEFS.
  var HIDDEN = [
    ["set_and_forget", "Set and Forget", "Five weekends in a row without a transfer.", "weekends", 5, "regular"],
    ["panic_buyer", "Panic Buyer", "Two or more paid transfers in one weekend.", "times", 1, "comeback"],
    ["participation_trophy", "Participation Trophy", "A Market weekend with 0 points.", "times", 1, "session_winner"],
    ["backmarkers", "Backmarkers", "All three of your drivers finished outside the top 8 of a race.", "times", 1, "ever_present"],
    ["family_business", "Family Business", "Two drivers and the constructor from the same team.", "times", 1, "weekend_double"],
    ["jinx", "The Jinx", "Your predicted race winner retired.", "times", 1, "dnf_oracle"],
    ["broken_crystal_ball", "Broken Crystal Ball", "Scored 0 on a session you predicted.", "times", 1, "sharp_eye"],
    ["second_thoughts", "Second Thoughts", "Changed your predicted race winner twice before the lock.", "changes", 2, "sharp_shooter"],
    ["deja_vu", "D\u00e9j\u00e0 Vu", "The same predicted winner in three GPs in a row.", "GPs in a row", 3, "big_weekend"],
    ["commitment_issues", "Commitment Issues", "Changed one prediction three times before the lock.", "changes", 3, "fastest_lap_caller"],
    ["contrarian", "The Contrarian", "Got something right that nobody else in the group predicted.", "times", 1, "title_caller"]
  ];

  var BY_KEY = {};
  DEFS.forEach(function (d) { BY_KEY[d.key] = d; });
  HIDDEN.forEach(function (h) {
    BY_KEY[h[0]] = { key: h[0], name: h[1], text: h[2], unit: h[3], tiers: [[h[4], 3]], hidden: true };
    EMBLEM[h[0]] = EMBLEM[h[5]];
  });
  EMBLEM.market_points = function (c) {
    var out = sh(c, rectD(3, 5, 2.5, 31), "main") + sh(c, rectD(3, 34, 34, 2.5), "main");
    out += sh(c, rectD(8, 24, 6, 10), "main") + sh(c, rectD(18, 17, 6, 17), "main");
    out += sh(c, rectD(28, 8, 6, 26), "accent");
    return out;
  };
  EMBLEM.big_haul = function (c) {
    var out = sh(c, polyD([[10, 4], [30, 4], [28, 20], [24, 25], [16, 25], [12, 20]]), "main");
    out += sh(c, polyD([[10, 7], [5, 7], [6, 16], [13, 21]]), "accent");
    out += sh(c, polyD([[30, 7], [35, 7], [34, 16], [27, 21]]), "accent");
    out += sh(c, rectD(18, 24, 4, 8), "accent") + sh(c, rectD(12, 32, 16, 4), "main");
    return out;
  };
  EMBLEM.top_market = function (c) {
    var out = sh(c, polyD([[20, 2], [24, 11], [34, 12], [27, 19], [29, 29], [20, 24], [11, 29], [13, 19], [6, 12], [16, 11]]), "accent");
    out += sh(c, rectD(7, 31, 26, 4), "main") + sh(c, rectD(11, 36, 18, 3), "main");
    return out;
  };
  EMBLEM.loyal_manager = function (c) {
    var out = sh(c, circleD(20, 8, 4), "accent");
    out += sh(c, circleD(8, 15, 3), "main") + sh(c, circleD(32, 15, 3), "main");
    out += sh(c, polyD([[14, 14], [18, 12], [22, 12], [26, 14], [29, 28], [11, 28]]), "main");
    out += sh(c, polyD([[2, 22], [8, 18], [13, 20], [15, 30], [2, 30]]), "accent");
    out += sh(c, polyD([[27, 20], [32, 18], [38, 22], [38, 30], [25, 30]]), "accent");
    out += sh(c, rectD(7, 32, 26, 4), "main");
    return out;
  };
  EMBLEM.set_and_forget = function (c) {
    var out = ln(c, "M5 8H35V35H5Z", "main", 2);
    out += sh(c, rectD(5, 8, 30, 5), "accent");
    out += sh(c, rectD(10, 4, 3, 8), "main") + sh(c, rectD(27, 4, 3, 8), "main");
    out += digit(c, "5", 13, 16, 14, 17, 3);
    out += sh(c, circleD(31, 31, 5), "main") + sh(c, barD(28, 31, 30, 33, 1.8), "accent") + sh(c, barD(30, 33, 34, 28, 1.8), "accent");
    return out;
  };
  EMBLEM.panic_buyer = function (c) {
    var out = sh(c, polyD([[4, 7], [25, 7], [37, 19], [19, 37], [4, 22]]), "main");
    out += sh(c, circleD(10, 13, 2), "dark");
    out += sh(c, polyD([[23, 10], [16, 22], [21, 22], [17, 32], [29, 18], [23, 18]]), "accent");
    out += sh(c, barD(6, 34, 13, 27, 2), "red");
    return out;
  };
  EMBLEM.participation_trophy = function (c) {
    var out = sh(c, polyD([[10, 5], [30, 5], [28, 17], [24, 22], [16, 22], [12, 17]]), "main");
    out += sh(c, polyD([[10, 8], [5, 8], [6, 15], [13, 19]]), "accent");
    out += sh(c, polyD([[30, 8], [35, 8], [34, 15], [27, 19]]), "accent");
    out += sh(c, ringD(20, 13, 4.5, 1.7), "red");
    out += sh(c, rectD(18, 22, 4, 8), "main") + sh(c, rectD(12, 30, 16, 4), "main");
    return out;
  };
  EMBLEM.backmarkers = function (c) {
    var out = sh(c, rectD(34, 3, 2, 33), "accent") + flagCells(c, 27, 3, 2, 4, 3.5, 1, "main");
    function car(x, y, role) {
      return sh(c, polyD([[x, y + 5], [x + 3, y + 2], [x + 9, y + 2], [x + 12, y + 5], [x + 13, y + 8], [x - 1, y + 8]]), role) +
        sh(c, circleD(x + 2, y + 9, 1.7), "dark") + sh(c, circleD(x + 10, y + 9, 1.7), "dark");
    }
    out += car(3, 5, "main") + car(8, 16, "accent") + car(3, 27, "main");
    return out;
  };
  EMBLEM.family_business = function (c) {
    var out = sh(c, circleD(13, 12, 6), "main") + sh(c, circleD(27, 12, 6), "main");
    out += sh(c, polyD([[5, 30], [7, 21], [13, 18], [19, 21], [21, 30]]), "accent");
    out += sh(c, polyD([[19, 30], [21, 21], [27, 18], [33, 21], [35, 30]]), "accent");
    out += sh(c, polyD([[9, 31], [20, 27], [31, 31], [28, 36], [12, 36]]), "main");
    out += sh(c, rectD(16, 30, 8, 2.5), "red");
    return out;
  };
  EMBLEM.jinx = function (c) {
    var out = sh(c, rectD(5, 3, 2, 33), "main") + flagCells(c, 8, 4, 5, 4, 4.5, 1, "main");
    out += digit(c, "1", 16, 14, 10, 19, 2.5);
    out += sh(c, barD(24, 17, 36, 29, 3.4), "red") + sh(c, barD(36, 17, 24, 29, 3.4), "red");
    return out;
  };
  EMBLEM.broken_crystal_ball = function (c) {
    var out = sh(c, ringD(20, 19, 16, 2.2), "main");
    out += sh(c, circleD(20, 19, 7), "accent");
    out += ln(c, "M20 3L17 12L22 17L16 22L20 27L16 35", "red", 2.2);
    out += ln(c, "M17 12L10 10M22 17L30 13M16 22L8 27M20 27L29 32", "main", 1.6);
    return out;
  };
  EMBLEM.second_thoughts = function (c) {
    var out = digit(c, "1", 15, 11, 10, 19, 2.4);
    out += sh(c, barD(7, 9, 13, 9, 2), "main") + sh(c, polyD([[7, 9], [11, 5], [11, 13]]), "accent");
    out += sh(c, barD(27, 31, 33, 31, 2), "main") + sh(c, polyD([[33, 31], [29, 27], [29, 35]]), "accent");
    out += sh(c, barD(8, 17, 12, 13, 1.6), "red") + sh(c, barD(28, 27, 32, 23, 1.6), "red");
    return out;
  };
  EMBLEM.deja_vu = function (c) {
    var out = "";
    [4, 15, 26].forEach(function (x, i) {
      out += sh(c, rectD(x, 6 + (i === 1 ? 0 : 4), 8, 25), i === 1 ? "accent" : "main");
      out += digit(c, "1", x + 2.4, 11 + (i === 1 ? 0 : 4), 3.5, 14, 1);
    });
    out += sh(c, rectD(4, 34, 30, 2), "red");
    return out;
  };
  EMBLEM.commitment_issues = function (c) {
    var out = ln(c, "M4 5H29V34H4Z", "main", 2);
    out += sh(c, rectD(8, 10, 4, 4), "accent") + sh(c, rectD(8, 19, 4, 4), "main") + sh(c, rectD(8, 28, 4, 3), "main");
    out += sh(c, rectD(15, 11, 10, 2), "main") + sh(c, rectD(15, 20, 10, 2), "main") + sh(c, rectD(15, 28, 7, 2), "main");
    out += sh(c, barD(23, 29, 35, 17, 3), "accent");
    out += sh(c, polyD([[31, 15], [37, 15], [37, 21]]), "red");
    return out;
  };
  EMBLEM.contrarian = function (c) {
    var out = "";
    [7, 17, 27].forEach(function (y) {
      out += sh(c, rectD(3, y, 4, 4), "main") + sh(c, rectD(10, y + 1, 13, 2), "main");
      out += sh(c, polyD([[23, y - 1], [29, y + 2], [23, y + 5]]), "main");
    });
    out += sh(c, rectD(32, 17, 4, 4), "accent") + sh(c, rectD(25, 18, 6, 2), "red");
    out += sh(c, polyD([[25, 15], [19, 19], [25, 23]]), "red");
    return out;
  };

  // ---------- Redrawn emblems (30 Dec): one clear picture per unlock rule, readable at 56 px ----------
  function at(x, y, k, body) { return '<g transform="translate(' + x + ' ' + y + ') scale(' + k + ')">' + body + "</g>"; }
  function carD(c, x, y, k, role) {      // a small side-on race car, 20 x 9 before scaling
    return at(x, y, k, sh(c, "M0 6V3H2V5H6L8 2H12L13 4L20 6V7H0Z", role) + sh(c, circleD(4.5, 7, 2.4) + circleD(15.5, 7, 2.4), "accent"));
  }
  EMBLEM.sharp_shooter = function (c) {      // an arrow in the middle of a round target
    return sh(c, ringD(18, 22, 16, 3), "main") + sh(c, ringD(18, 22, 9, 3), "main") + sh(c, circleD(18, 22, 2.6), "red") +
      sh(c, barD(19, 21, 35, 5, 3), "accent") + sh(c, polyD([[31, 2], [34, 6], [38, 9], [32, 8]]), "accent");
  };
  EMBLEM.market_points = function (c) {      // a stack of coins and a rising arrow
    var out = "";
    [33, 27, 21, 15].forEach(function (y, i) { out += sh(c, rectD(3, y, 19, 4.6), i === 3 ? "accent" : "main"); });
    return out + sh(c, barD(31, 36, 31, 13, 5), "accent") + sh(c, polyD([[24, 15], [31, 3], [38, 15]]), "accent");
  };
  EMBLEM.big_haul = function (c) {      // one overflowing sack: a single big weekend
    return sh(c, "M15 13H25C33 18 37 25 36 31Q35 38 28 38H12Q5 38 4 31C3 25 7 18 15 13Z", "main") +
      sh(c, rectD(14, 11, 12, 3.5), "accent") + sh(c, polyD([[15, 11], [12, 3], [18, 6], [20, 1], [23, 6], [29, 3], [25, 11]]), "accent") +
      sh(c, barD(20, 19, 20, 33, 3.4), "dark") + sh(c, barD(13, 26, 27, 26, 3.4), "dark");
  };
  EMBLEM.top_market = function (c) {      // first place: a podium with a crown on the top step
    return sh(c, rectD(13, 18, 14, 20), "main") + sh(c, rectD(2, 27, 11, 11), "main") + sh(c, rectD(27, 31, 11, 7), "main") +
      sh(c, polyD([[11, 14], [10, 2], [16, 8], [20, 1], [24, 8], [30, 2], [29, 14]]), "accent") + at(17.5, 22, 0.4, sh(c, polyD(ONE), "dark"));
  };
  EMBLEM.loyal_manager = function (c) {      // all four seats filled: three drivers and a car
    var out = "";
    [8, 20, 32].forEach(function (x) { out += sh(c, circleD(x, 8, 4.2), "main") + sh(c, "M" + (x - 5.5) + " 21Q" + x + " 9 " + (x + 5.5) + " 21Z", "main"); });
    return out + carD(c, 5, 24, 1.5, "accent");
  };
  EMBLEM.set_and_forget = function (c) {      // a locked padlock over five weekends
    var out = ln(c, "M12 17V11Q12 3 20 3Q28 3 28 11V17", "main", 3.6) + sh(c, rectD(7, 16, 26, 16), "main") +
      sh(c, circleD(20, 22, 2.8), "dark") + sh(c, rectD(18.6, 23, 2.8, 6), "dark");
    for (var i = 0; i < 5; i++) { out += sh(c, rectD(5 + i * 6.5, 35, 4, 4), "accent"); }
    return out;
  };
  EMBLEM.panic_buyer = function (c) {      // two swaps and an alarm: transfers that cost points
    return sh(c, barD(3, 11, 20, 11, 4), "main") + sh(c, polyD([[18, 4], [27, 11], [18, 18]]), "main") +
      sh(c, barD(27, 29, 10, 29, 4), "main") + sh(c, polyD([[12, 22], [3, 29], [12, 36]]), "main") +
      sh(c, rectD(32, 6, 6, 20), "red") + sh(c, rectD(32, 30, 6, 6), "red");
  };
  EMBLEM.participation_trophy = function (c) {      // a rosette for scoring 0
    return sh(c, polyD([[11, 24], [6, 39], [13, 36], [18, 39], [20, 26]]), "accent") + sh(c, polyD([[29, 24], [34, 39], [27, 36], [22, 39], [20, 26]]), "accent") +
      sh(c, circleD(20, 16, 15), "main") + sh(c, ringD(20, 16, 11.5, 1.6), "accent") + (c.locked ? "" : sh(c, rectD(15, 8, 10, 16), "dark") + sh(c, rectD(18.5, 11.5, 3, 9), "main"));
  };
  EMBLEM.backmarkers = function (c) {      // three cars below the top-8 line
    var out = digit(c, "8", 3, 1, 9, 15, 2.6);
    out += sh(c, rectD(15, 7, 5, 3), "red") + sh(c, rectD(23, 7, 5, 3), "red") + sh(c, rectD(31, 7, 6, 3), "red");
    return out + carD(c, 1, 20, 0.95, "main") + carD(c, 21, 20, 0.95, "main") + carD(c, 11, 30, 0.95, "main");
  };
  EMBLEM.family_business = function (c) {      // two drivers and a car under one roof
    return sh(c, polyD([[1, 17], [20, 2], [39, 17], [34, 17], [20, 7], [6, 17]]), "accent") +
      sh(c, circleD(13, 18, 4.5) + circleD(27, 18, 4.5), "main") + carD(c, 6, 27, 1.4, "main");
  };
  EMBLEM.jinx = function (c) {      // lightning splits the predicted winner
    return at(8, 4, 1.05, sh(c, polyD(ONE), "main")) + sh(c, polyD([[35, 1], [20, 21], [27, 21], [13, 39], [21, 25], [15, 25], [26, 1]]), "dark") +
      sh(c, polyD([[34, 2], [22, 19], [30, 19], [15, 37], [22, 23], [17, 23], [27, 2]]), "red");
  };
  EMBLEM.broken_crystal_ball = function (c) {      // a cracked ball on its stand
    return sh(c, circleD(20, 17, 15.5), "main") + sh(c, polyD([[9, 30], [31, 30], [35, 39], [5, 39]]), "accent") +
      sh(c, polyD([[22, 1], [16, 12], [22, 16], [15, 23], [20, 33], [23, 25], [20, 22], [27, 15], [21, 11], [27, 3]]), "dark") +
      sh(c, barD(16, 12, 8, 10, 1.8), "dark") + sh(c, barD(27, 15, 33, 20, 1.8), "dark");
  };
  EMBLEM.second_thoughts = function (c) {      // a change of mind about first place: a loop around the 1
    return ln(c, "M6 24Q2 6 20 4Q29 3 33 9", "accent", 3.6) + sh(c, polyD([[38, 4], [37, 16], [26, 12]]), "accent") +
      ln(c, "M34 16Q38 34 20 36Q11 37 7 31", "accent", 3.6) + sh(c, polyD([[2, 36], [3, 24], [14, 28]]), "accent") +
      at(14.5, 10, 0.62, sh(c, polyD(ONE), "main"));
  };
  EMBLEM.deja_vu = function (c) {      // the same flag three times
    var out = "";
    [[2, 2], [10, 12], [18, 22]].forEach(function (p, i) {
      out += sh(c, rectD(p[0], p[1], 2.5, 17), i === 2 ? "accent" : "main") + sh(c, polyD([[p[0] + 3, p[1]], [p[0] + 19, p[1]], [p[0] + 14, p[1] + 5], [p[0] + 19, p[1] + 10], [p[0] + 3, p[1] + 10]]), i === 2 ? "accent" : "main");
    });
    return out;
  };
  EMBLEM.commitment_issues = function (c) {      // a big eraser-tipped pencil over three crossed-out tries
    var out = "";
    [6, 15, 24].forEach(function (y) { out += sh(c, barD(2, y + 3, 15, y + 3, 3), "main") + sh(c, barD(4, y + 6, 13, y, 1.8), "red"); });
    return out + sh(c, barD(21, 29, 34, 9, 8), "accent") + sh(c, barD(34.5, 8.2, 37, 4.3, 8), "red") + sh(c, polyD([[17.5, 27], [24.5, 31.5], [17, 37]]), "main");
  };
  EMBLEM.contrarian = function (c) {      // three go one way, one goes the other
    var out = "";
    [5, 15, 25].forEach(function (y) { out += sh(c, barD(2, y, 17, y, 3.4), "main") + sh(c, polyD([[16, y - 5], [23, y], [16, y + 5]]), "main"); });
    return out + sh(c, barD(38, 34, 17, 34, 5), "accent") + sh(c, polyD([[19, 27], [8, 34], [19, 40]]), "accent");
  };

  root.LO_ACH = { DEFS: DEFS, BY_KEY: BY_KEY, STEP_LABEL: STEP_LABEL, badgeSvg: badgeSvg, COLORS: C };
  if (typeof module !== "undefined" && module.exports) { module.exports = root.LO_ACH; }
})(typeof window !== "undefined" ? window : this);