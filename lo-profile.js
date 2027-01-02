// Lights Out: shared profile logic. Levels, ranks, avatars and rank badges.
// Used by the Account page and the home standings. No network calls in this file.
(function () {
  "use strict";

  // ---------- Levels ----------
  // XP is the player's lifetime points. Level n needs 100 * (n - 1)^1.6 XP in total.
  var LEVEL_CAP = 50;

  function xpForLevel(n) {
    return n <= 1 ? 0 : Math.round(100 * Math.pow(n - 1, 1.6));
  }

  function levelFor(xp) {
    var total = Math.max(0, Math.floor(Number(xp) || 0));
    var level = 1;
    while (level < LEVEL_CAP && total >= xpForLevel(level + 1)) { level++; }
    var floor = xpForLevel(level);
    var ceil = level >= LEVEL_CAP ? floor : xpForLevel(level + 1);
    var span = Math.max(1, ceil - floor);
    return {
      xp: total,
      level: level,
      floor: floor,
      ceil: ceil,
      into: total - floor,
      toNext: level >= LEVEL_CAP ? 0 : ceil - total,
      progress: level >= LEVEL_CAP ? 1 : (total - floor) / span,
      maxed: level >= LEVEL_CAP
    };
  }

  // ---------- Ranks ----------
  var RANKS = [
    { name: "Rookie", from: 1 },
    { name: "Midfielder", from: 4 },
    { name: "Points Finisher", from: 8 },
    { name: "Podium Regular", from: 12 },
    { name: "Race Winner", from: 18 },
    { name: "Champion", from: 25 },
    { name: "Legend", from: 35 }
  ];

  function tierFor(level) {
    var tier = 0;
    for (var i = 0; i < RANKS.length; i++) { if (level >= RANKS[i].from) { tier = i; } }
    return tier;
  }

  function rankFor(level) {
    var tier = tierFor(level);
    var next = RANKS[tier + 1] || null;
    return { tier: tier, name: RANKS[tier].name, nextName: next ? next.name : null, nextFrom: next ? next.from : null };
  }

  // ---------- Rank badge (viewBox 48 x 56) ----------
  var YELLOW = "#ffd400", INK = "#0d0e10", WHITE = "#f3f3f0", RED = "#e0262c", PLATE = "#1b1e24";
  var SHIELD = "M5 3 H43 V36 L24 53 L5 36 Z";
  var INNER = "M9 7 H39 V34 L24 47 L9 34 Z";

  function chevrons(count, colour, top) {
    var out = "";
    for (var i = 0; i < count; i++) {
      var y = top + i * 7;
      out += '<path d="M14 ' + y + ' L24 ' + (y + 7) + ' L34 ' + y + '" fill="none" stroke="' + colour +
        '" stroke-width="3" stroke-linejoin="miter"/>';
    }
    return out;
  }

  function checker(x, y, cols, rows, size, colour) {
    var out = "";
    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        if ((r + c) % 2 === 0) {
          out += '<rect x="' + (x + c * size) + '" y="' + (y + r * size) + '" width="' + size + '" height="' + size + '" fill="' + colour + '"/>';
        }
      }
    }
    return out;
  }

  function badgeSvg(tier, size) {
    var t = Math.max(0, Math.min(RANKS.length - 1, tier | 0));
    var g = "";
    if (t === 0) {
      g = '<path d="' + SHIELD + '" fill="' + PLATE + '" stroke="#5a606a" stroke-width="2"/>' + chevrons(1, "#8f98a3", 21);
    } else if (t === 1) {
      g = '<path d="' + SHIELD + '" fill="' + PLATE + '" stroke="#8f98a3" stroke-width="2"/>' + chevrons(2, "#c9ccd1", 18);
    } else if (t === 2) {
      g = '<path d="' + SHIELD + '" fill="' + PLATE + '" stroke="' + WHITE + '" stroke-width="2"/>' +
        '<rect x="5" y="3" width="5" height="5" fill="' + WHITE + '"/><rect x="38" y="3" width="5" height="5" fill="' + WHITE + '"/>' +
        chevrons(3, WHITE, 15);
    } else if (t === 3) {
      g = '<path d="' + SHIELD + '" fill="' + PLATE + '" stroke="' + WHITE + '" stroke-width="2"/>' +
        '<rect x="5" y="3" width="38" height="8" fill="' + YELLOW + '"/>' + chevrons(3, WHITE, 17);
    } else if (t === 4) {
      g = '<path d="' + SHIELD + '" fill="' + YELLOW + '" stroke="' + YELLOW + '" stroke-width="2"/>' +
        checker(7, 5, 9, 2, 4, INK) + chevrons(3, INK, 17);
    } else if (t === 5) {
      g = '<path d="' + SHIELD + '" fill="' + YELLOW + '" stroke="' + YELLOW + '" stroke-width="2"/>' +
        '<path d="' + INNER + '" fill="none" stroke="' + INK + '" stroke-width="1.5"/>' +
        checker(12, 10, 6, 2, 4, INK) + chevrons(3, INK, 21);
    } else {
      var lights = "";
      for (var i = 0; i < 5; i++) { lights += '<rect x="' + (10 + i * 6.6) + '" y="8" width="4.6" height="4.6" fill="' + RED + '"/>'; }
      g = '<path d="' + SHIELD + '" fill="' + INK + '" stroke="' + YELLOW + '" stroke-width="2.5"/>' +
        '<path d="' + INNER + '" fill="none" stroke="' + YELLOW + '" stroke-width="1"/>' + lights + chevrons(3, YELLOW, 20);
    }
    var w = size || 48;
    return '<svg class="rank-badge" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 56" width="' + w + '" height="' +
      Math.round(w * 56 / 48) + '" role="img" aria-label="' + RANKS[t].name + ' rank">' + g + "</svg>";
  }

  // ---------- Avatar (helmet on a tile, viewBox 64 x 64) ----------
  // Code format: p<pattern>-c<accent>-b<base>-v<visor>-s<number colour>-n<number>
  //   then -g<background>-t<strip>-r<plate>-d<decal>, then -f<number design>-w<0 side, 1 rear>-k<decal colour>
  // Older codes without the b/v/s part (p3-c5-n27) still work and use the defaults.
  var PATTERNS = ["Trim", "Stripe", "Twin stripe", "Chevron", "Split", "Diagonal", "Dots", "Checker", "Front", "Cap", "Ring", "Zigzag", "Lightning", "Flames", "Champion laurel",
    "Traces", "Slipstream", "Claw", "Honeycomb", "Waves", "Splinter", "Dragon scales", "Wings"];

  // Accent colours (the pattern) and base colours (the shell).
  var COLOURS = [
    { name: "Yellow", hex: "#ffd400" }, { name: "White", hex: "#f3f3f0" },
    { name: "Steel", hex: "#8f98a3" }, { name: "Sand", hex: "#c9a26b" },
    { name: "Sage", hex: "#7fa383" }, { name: "Sky", hex: "#7e95b5" },
    { name: "Plum", hex: "#a07fb0" }, { name: "Rose", hex: "#c28d8d" },
    { name: "Ink", hex: "#0d0e10" }, { name: "Teal", hex: "#5fa8a0" },
    // 10 and up are level rewards
    { name: "Red", hex: "#e0262c" }, { name: "Orange", hex: "#ff7a1a" }, { name: "Lime", hex: "#a6e22e" }, { name: "Emerald", hex: "#1fbf75" }, { name: "Cyan", hex: "#22d3ee" }, { name: "Azure", hex: "#2f7cf6" }, { name: "Violet", hex: "#7c4dff" }, { name: "Magenta", hex: "#e83e8c" }, { name: "Coral", hex: "#ff6f61" }, { name: "Ice", hex: "#bfe9ff" }
  ];
  var BASES = [
    { name: "Charcoal", hex: "#262a31" }, { name: "White", hex: "#e9e9e4" },
    { name: "Yellow", hex: "#ffd400" }, { name: "Steel", hex: "#6e7782" },
    { name: "Sand", hex: "#a98a5a" }, { name: "Sage", hex: "#5f7f66" },
    { name: "Sky", hex: "#5f7894" }, { name: "Plum", hex: "#7b5f8a" },
    { name: "Rose", hex: "#a46f6f" }, { name: "Black", hex: "#0f1114" },
    // rank rewards: 10 carbon, 11 chrome, 12 gold, 13 Legend holographic
    { name: "Carbon", hex: "#1c1f24", finish: "carbon" }, { name: "Chrome", hex: "#b9c2cc", finish: "chrome" },
    { name: "Gold leaf", hex: "#d9a520", finish: "gold" }, { name: "Legend holographic", hex: "#8a7cff", finish: "holo" }
  ];
  var VISORS = [
    { name: "Smoke", hex: "#0a0b0d" }, { name: "Gold", hex: "#b8892f" },
    { name: "Mirror", hex: "#aeb8c2" }, { name: "Blue", hex: "#3f6a94" },
    { name: "Rainbow", hex: "#7c4dff", finish: "rainbow" }
  ];
  var STYLES = ["White", "Accent", "Dark"];

  // ---------- Level rewards (migration 046 holds the same list and enforces it) ----------
  // index 0 of each list is free; item i is unlocked at its level
  var BACKGROUNDS = [{ name: "Default", hex: "#15181d" }, { name: "Navy", hex: "#14213d" }, { name: "Racing green", hex: "#0f3d2e" }, { name: "Burgundy", hex: "#4a1220" }, { name: "Purple", hex: "#2a1a47" }, { name: "Deep teal", hex: "#0e3a40" }, { name: "Brown", hex: "#3a291b" }, { name: "Slate", hex: "#3a4250" }, { name: "Crimson", hex: "#6a121b" }, { name: "Olive", hex: "#384014" }, { name: "Royal blue", hex: "#102080" }];
  var STRIPS = [{ name: "None", hex: "" }, { name: "Red", hex: "#e0262c" }, { name: "Yellow", hex: "#ffd400" }, { name: "White", hex: "#f3f3f0" }, { name: "Blue", hex: "#2f7cf6" }, { name: "Green", hex: "#1fbf75" }, { name: "Orange", hex: "#ff7a1a" }, { name: "Pink", hex: "#e83e8c" }, { name: "Cyan", hex: "#22d3ee" }];
  var PLATES = ["Circle", "Square", "Diamond", "Hexagon", "Shield", "Pill", "Octagon"];
  var DECALS = ["None", "Star", "Bolt", "Heart", "Clover", "Flame", "Dice", "Crown", "Flag", "Moon"];
  // slot: c accent colour, g background, t visor strip, r number plate, d chin decal
  var SLOTS = { c: { key: "colour", first: 10, count: 10, label: "Accent colour" }, g: { key: "background", first: 1, count: 10, label: "Background" },
    t: { key: "strip", first: 1, count: 8, label: "Visor strip" }, r: { key: "plate", first: 1, count: 6, label: "Number plate" },
    d: { key: "decal", first: 1, count: 9, label: "Decal" } };
  var NUMBER_SETS = ["Classic", "Apex", "Heritage", "Sumi", "Forge", "Monolith", "Gothic"];
  var PLACES = ["Sides", "Rear"];
  var TINTS = ["White", "Accent", "Dark"];
  var RANK_LEVELS = [4, 8, 12, 18, 25, 35];      // kept for the rank rewards
  var ORDER = "cgdtrcgdtrcgdtcgdrtcgdcgtrdcgtdrcgtdcgrtdcg";

  // one major reward at each rank promotion (migration 047)
  var RANK_REWARDS = [
    { level: 4, slot: "b", key: "base", index: 10 }, { level: 8, slot: "p", key: "pattern", index: 12 }, { level: 8, slot: "p", key: "pattern", index: 13 },
    { level: 12, slot: "b", key: "base", index: 11 }, { level: 12, slot: "v", key: "visor", index: 4 }, { level: 18, slot: "b", key: "base", index: 12 },
    { level: 25, slot: "p", key: "pattern", index: 14 }, { level: 35, slot: "b", key: "base", index: 13 },
    // number designs, one per rank promotion (migration 048)
    { level: 4, slot: "f", key: "design", index: 1 }, { level: 8, slot: "f", key: "design", index: 2 }, { level: 12, slot: "f", key: "design", index: 3 },
    { level: 18, slot: "f", key: "design", index: 4 }, { level: 25, slot: "f", key: "design", index: 5 }, { level: 35, slot: "f", key: "design", index: 6 }
  ];

  // extra patterns (migration 049): a second item at these levels, so earlier unlocks do not move
  var EXTRA_REWARDS = [3, 5, 6, 7, 9, 10, 11, 14].map(function (level, i) {
    return { level: level, slot: "p", key: "pattern", index: 15 + i };
  });

  var UNLOCKS = (function () {
    var out = [], used = {}, level = 2;
    ORDER.split("").forEach(function (slot) {
      while (RANK_LEVELS.indexOf(level) !== -1) { level++; }
      used[slot] = used[slot] || 0;
      var index = SLOTS[slot].first + used[slot]++;
      out.push({ level: level++, slot: slot, key: SLOTS[slot].key, index: index });
    });
    return out;
  })();

  function unlockLevel(key, index) {
    var found = UNLOCKS.concat(RANK_REWARDS, EXTRA_REWARDS).filter(function (u) { return u.key === key && u.index === index; })[0];
    return found ? found.level : 1;
  }
  // everything gained after level "from" up to level "to", in level order
  function rewardsBetween(from, to) {
    return UNLOCKS.concat(RANK_REWARDS, EXTRA_REWARDS).filter(function (u) { return u.level > from && u.level <= to; })
      .sort(function (a, b) { return a.level - b.level; });
  }
  function itemName(u) {
    if (u.key === "pattern") { return PATTERNS[u.index] + " pattern"; }
    if (u.key === "base") { return BASES[u.index].name + " shell"; }
    if (u.key === "visor") { return VISORS[u.index].name + " visor"; }
    if (u.key === "design") { return NUMBER_SETS[u.index] + " numbers"; }
    var list = { colour: COLOURS, background: BACKGROUNDS, strip: STRIPS, plate: PLATES, decal: DECALS }[u.key];
    var item = list[u.index];
    return (item.name || item) + " " + SLOTS[u.slot].label.toLowerCase();
  }

  var BODY = "M9 40 C9 22 21 11 35 11 C49 11 57 22 57 35 L57 45 C57 49 54 52 50 52 L18 52 C12 52 9 47 9 40 Z";
  var VISOR = "M33 27 L57 29 L57 41 L29 41 C27 35 29 30 33 27 Z";

  // The racing number sits in a roundel on the rear cheek of the shell. Patterns only use the
  // crown (above y 32) or the front, so they never run under the number.
  var ROUNDEL = { x: 20, y: 41.5, r: 8 };

  function patternShapes(p, c) {
    switch (p) {
      case 0: return '<path d="' + VISOR + '" fill="none" stroke="' + c + '" stroke-width="7" stroke-linejoin="round"/>';
      case 1: return '<path d="M10 25 Q30 -3 58 15 L58 25 Q32 7 10 32 Z" fill="' + c + '"/>';
      case 2: return '<path d="M10 17 Q30 -11 58 6 L58 10.5 Q32 -4 10 21.5 Z" fill="' + c + '"/><path d="M10 29 Q30 1 58 18 L58 23.5 Q32 9 10 34 Z" fill="' + c + '"/>';
      case 3: return '<path d="M16 15 L27 21 L16 27 L21 27 L32 21 L21 15 Z" fill="' + c + '"/><path d="M29 12 L40 18 L29 24 L34 24 L45 18 L34 12 Z" fill="' + c + '"/>';
      case 4: return '<rect x="0" y="0" width="64" height="31" fill="' + c + '"/>';
      case 5: return '<path d="M16 32 L38 6 L48 6 L26 32 Z" fill="' + c + '"/>';
      case 6: return [[15, 27], [20, 20], [27, 16], [35, 14], [43, 15], [50, 19]].map(function (d) {
        return '<circle cx="' + d[0] + '" cy="' + d[1] + '" r="2.8" fill="' + c + '"/>'; }).join("");
      case 7: return checker(12, 17, 8, 2, 5, c);
      case 8: return '<rect x="46" y="0" width="20" height="64" fill="' + c + '"/>';
      case 9: return '<path d="M0 0 H64 V19 Q36 11 0 24 Z" fill="' + c + '"/>';
      case 10: return '<circle cx="27" cy="21" r="7" fill="none" stroke="' + c + '" stroke-width="3.5"/><circle cx="27" cy="21" r="2.5" fill="' + c + '"/>';
      case 11: return '<path d="M10 25 L17 17 L24 25 L31 17 L38 25 L45 17 L52 25" fill="none" stroke="' + c + '" stroke-width="3.4"/>';
      case 12: return '<path d="M38 9L22 24H31L24 33L47 19H37L46 9Z" fill="' + c + '"/>';
      case 13: return '<path d="M60 31C48 33 38 31 27 33C36 28 33 27 20 27C34 23 30 20 17 19C34 17 36 14 30 11C45 12 56 20 60 31Z" fill="' + c + '"/>';
      case 14: return '<g fill="' + c + '">' + [[17,27,-70],[19,21,-50],[23,17,-30],[28,14,-12],[43,14,12],[48,17,30],[52,21,50],[54,27,70]].map(function (l) {
        return '<ellipse cx="' + l[0] + '" cy="' + l[1] + '" rx="2.2" ry="4.2" transform="rotate(' + l[2] + " " + l[0] + " " + l[1] + ')"/>'; }).join("") +
        '<path d="M35.5 15L37.3 19.5L42 19.7L38.4 22.6L39.6 27L35.5 24.5L31.4 27L32.6 22.6L29 19.7L33.7 19.5Z"/></g>';
    }
    // patterns 15 and up exist only as 3D art; the car on the Championship page uses its side view
    if (window.LO_PATTERNS_3D && typeof document !== "undefined") {
      return '<image x="9" y="11" width="48" height="41" preserveAspectRatio="none" href="' +
        window.LO_PATTERNS_3D.flat(p, { accent: c, ink: "#f3f3f0", shade: shadeOf(c) }) + '"/>';
    }
    return '<path data-pattern="' + p + '" d="M9 ' + (p + 12) + 'H57V' + (p + 16) + 'H9Z" fill="' + c + '"/>';
  }

  var uid = 0;

  function parseAvatar(code) {
    var m = /^p(\d{1,2})-c(\d{1,2})(?:-b(\d{1,2})-v(\d)-s(\d))?-n(\d{1,2})(?:-g(\d{1,2})-t(\d)-r(\d)-d(\d)(?:-f(\d)-w(\d)-k(\d))?)?$/.exec(String(code || ""));
    if (!m || (m[2].length > 1 && m[2].charAt(0) === "0") || (m[3] && m[3].length > 1 && m[3].charAt(0) === "0") || (m[7] && m[7].length > 1 && m[7].charAt(0) === "0")) { return null; }
    var a = {
      pattern: parseInt(m[1], 10), colour: parseInt(m[2], 10),
      base: m[3] === undefined ? 0 : parseInt(m[3], 10),
      visor: m[4] === undefined ? 0 : parseInt(m[4], 10),
      style: m[5] === undefined ? 0 : parseInt(m[5], 10),
      number: parseInt(m[6], 10)
    };
    if (a.pattern > 22 || a.colour > 19 || a.base > 13 || a.visor > 4 || a.style > 2 || a.number < 1 || a.number > 99) { return null; }
    if (m[7] !== undefined) {
      a.background = parseInt(m[7], 10); a.strip = parseInt(m[8], 10); a.plate = parseInt(m[9], 10); a.decal = parseInt(m[10], 10);
      if (a.background > 10 || a.strip > 8 || a.plate > 6) { return null; }
      if (m[11] !== undefined) {
        a.design = parseInt(m[11], 10); a.place = parseInt(m[12], 10); a.tint = parseInt(m[13], 10);
        if (a.design > 6 || a.place > 1 || a.tint > 2) { return null; }
      }
    }
    return a;
  }

  // the reward part is written only when something in it is used, so older codes stay as they were
  function buildCode(a) {
    var tail = a.design || a.place || a.tint;
    var extra = tail || a.background || a.strip || a.plate || a.decal;
    return "p" + a.pattern + "-c" + a.colour + "-b" + (a.base || 0) + "-v" + (a.visor || 0) +
      "-s" + (a.style || 0) + "-n" + a.number +
      (extra ? "-g" + (a.background || 0) + "-t" + (a.strip || 0) + "-r" + (a.plate || 0) + "-d" + (a.decal || 0) : "") +
      (tail ? "-f" + (a.design || 0) + "-w" + (a.place || 0) + "-k" + (a.tint || 0) : "");
  }


  function hash(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  // A stable avatar for players who have not picked one yet.
  function defaultAvatar(userId) {
    var h = hash(String(userId || "player"));
    return { pattern: h % 12, colour: (h >>> 4) % 8, base: 0, visor: 0, style: 0, number: ((h >>> 8) % 99) + 1 };
  }

  function randomAvatar() {
    function r(n) { return Math.floor(Math.random() * n); }
    var a = { pattern: r(12), colour: r(10), base: r(10), visor: r(4), style: r(3), number: 1 + r(99) };
    if (a.colour < 8 && COLOURS[a.colour].hex === BASES[a.base].hex) { a.base = 0; }
    return a;
  }

  // Dark or light text for a given background.
  function inkOn(hex) {
    var n = parseInt(hex.slice(1), 16);
    var lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
    return lum > 0.55 ? "#0d0e10" : "#f3f3f0";
  }

  var PLATE_PATHS = ["",
    "M13 34.5H27Q28 34.5 28 36V47Q28 48.5 27 48.5H13Q12 48.5 12 47V36Q12 34.5 13 34.5Z",
    "M20 31.5L30 41.5L20 51.5L10 41.5Z",
    "M15.5 33.5H24.5L29.5 41.5L24.5 49.5H15.5L10.5 41.5Z",
    "M12 33.5H28V42Q28 48 20 51Q12 48 12 42Z",
    "M16 34.5H24C33 34.5 33 48.5 24 48.5H16C7 48.5 7 34.5 16 34.5Z",
    "M16.5 33.5H23.5L28 38V45L23.5 49.5H16.5L12 45V38Z"];
  var DECAL_PATHS = ["",
    "M0-5L1.4-1.6 5-1.5 2.2 1 3.1 4.6 0 2.6-3.1 4.6-2.2 1-5-1.5-1.4-1.6Z",
    "M1-5L-3 1H0L-1 5 3-1H0Z",
    "M0 4.5C-7 0-4-6 0-2C4-6 7 0 0 4.5Z",
    "M0 0C-6-1-3-7 0-3C3-7 6-1 0 0C6 1 3 7 0 3C-3 7-6 1 0 0Z",
    "M0-5C1-2 4-1 4 2A4 3.5 0 01-4 2C-4 0-3-1-2-2C-2 0-1 0 0-5Z",
    "M-4-4H4V4H-4ZM-2.5-2.5V-.8H-.8V-2.5ZM.8.8V2.5H2.5V.8Z",
    "M-5 3.5V-3.5L-2.2-.5 0-4.5 2.2-.5 5-3.5V3.5Z",
    "M-4-4.5H-2.8V5H-4ZM-2.8-4.5H4.5V1.5H-2.8ZM-.4-4.5V-1.5H2.1V-4.5ZM2.1-1.5V1.5H4.5V-1.5Z",
    "M2-5A5 5 0 102 5A6.5 6.5 0 012-5Z"];

  // special shells and the rainbow visor are gradients; the holographic one slowly shifts colour
  function finishFill(kind, id) {
    var stops = { chrome: ["#f7f9fb", "#8d99a6", "#e6ebf0", "#65707c", "#cfd6de"], gold: ["#fff1a8", "#d9a520", "#fbe08a", "#a9760c", "#f2c94c"],
      holo: ["#ff5fa2", "#ffd400", "#22d3ee", "#7c4dff", "#ff5fa2"], rainbow: ["#ff3b30", "#ffd400", "#1fbf75", "#2f7cf6", "#7c4dff"] }[kind];
    if (kind === "carbon") {
      return '<pattern id="' + id + '" width="4" height="4" patternUnits="userSpaceOnUse"><rect width="4" height="4" fill="#16181d"/>' +
        '<path d="M0 0H2V2H0ZM2 2H4V4H2Z" fill="#3b4049"/></pattern>';
    }
    return '<linearGradient id="' + id + '" x1="0" y1="0" x2="1" y2="1">' + stops.map(function (c, i) {
      return '<stop offset="' + (i / 4) + '" stop-color="' + c + '"/>'; }).join("") + "</linearGradient>";
  }

  // main, second and edge colour of a collectible number
  function numberColours(a) {
    var accent = COLOURS[a.colour].hex, style = a.style || 0;
    var main = style === 1 ? accent : (style === 2 ? "#0d0e10" : "#f3f3f0");
    return { main: main, second: style === 1 || accent === main ? (main === "#f3f3f0" ? "#e0262c" : "#f3f3f0") : accent,
      edge: inkOn(main) };
  }
  function decalColour(a) { return a.tint === 1 ? COLOURS[a.colour].hex : (a.tint === 2 ? "#0d0e10" : "#f3f3f0"); }

  // the 3D pattern art seen from the side; the older flat shapes are the fallback without a canvas
  function patternArt(a, accent, base) {
    if (window.LO_PATTERNS_3D && typeof document !== "undefined") {
      return '<image x="9" y="11" width="48" height="41" preserveAspectRatio="none" href="' +
        window.LO_PATTERNS_3D.flat(a.pattern, { accent: accent, ink: inkOn(base), shade: shadeOf(accent) }) + '"/>';
    }
    return patternShapes(a.pattern, accent);
  }
  function shadeOf(hex) {
    return "#" + [1, 3, 5].map(function (i) { return ("0" + Math.round(parseInt(hex.substr(i, 2), 16) * 0.6).toString(16)).slice(-2); }).join("");
  }

  function numberArt(a, disc, base, fs) {
    if (a.design && window.LO_NUMBERS) {
      var n = window.LO_NUMBERS.art(a.design, a.number, numberColours(a));
      var k = 0.11;
      return '<g transform="translate(' + (ROUNDEL.x - (n.width / 2 - 20) * k) + " " + (ROUNDEL.y - 70 * k) + ") scale(" + k + ')">' + n.body + "</g>";
    }
    return (a.plate ? '<path d="' + PLATE_PATHS[a.plate] + '" fill="' + disc + '" stroke="' + base + '" stroke-width="1.5"/>' :
      '<circle cx="' + ROUNDEL.x + '" cy="' + ROUNDEL.y + '" r="' + ROUNDEL.r + '" fill="' + disc + '" stroke="' + base + '" stroke-width="1.5"/>') +
      '<text x="' + ROUNDEL.x + '" y="' + (ROUNDEL.y + fs * 0.36) + '" text-anchor="middle" font-size="' + fs +
      '" font-weight="800" fill="' + inkOn(disc) + '" style="font-family:var(--font-display,Arial,sans-serif)">' + a.number + "</text>";
  }

  function avatarSvg(source, size, userId) {
    var a = typeof source === "string" ? parseAvatar(source) : source;
    if (!a) { a = defaultAvatar(userId); }
    var id = "av" + (++uid);
    var accent = COLOURS[a.colour].hex;
    var base = BASES[a.base || 0].hex;
    var visor = VISORS[a.visor || 0];
    var shell = BASES[a.base || 0];
    var defs = (shell.finish ? finishFill(shell.finish, id + "s") : "") + (visor.finish ? finishFill(visor.finish, id + "v") : "");
    var shellFill = shell.finish ? "url(#" + id + "s)" : base;
    var visorFill = visor.finish ? "url(#" + id + "v)" : visor.hex;
    var holo = shell.finish === "holo";
    var style = a.style || 0;
    var disc = style === 1 ? accent : (style === 2 ? "#0d0e10" : "#f3f3f0");
    var w = size || 64;
    var fs = a.number < 10 ? 13 : 11;
    return '<svg class="avatar-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="' + w + '" height="' + w +
      '" role="img" aria-label="Helmet avatar, number ' + a.number + '">' +
      '<defs><clipPath id="' + id + '"><path d="' + BODY + '"/></clipPath>' + defs + '</defs>' +
      (holo ? '<style>@media (prefers-reduced-motion:no-preference){.av-holo{animation:av-holo 6s linear infinite}@keyframes av-holo{to{filter:hue-rotate(360deg)}}}</style>' : "") +
      '<rect width="64" height="64" fill="' + BACKGROUNDS[a.background || 0].hex + '"/>' +
      '<g transform="translate(-7.6 -6)  scale(1.2)">' +
      '<path d="' + BODY + '" fill="' + shellFill + '"' + (holo ? ' class="av-holo"' : "") + '/>' +
      '<g clip-path="url(#' + id + ')">' + patternArt(a, accent, base) + "</g>" +
      '<path d="' + VISOR + '" fill="' + visorFill + '" stroke="#15181d" stroke-width="1"/>' +
      '<path d="M36 30 L52 31.5" stroke="#ffffff" stroke-opacity="0.28" stroke-width="1.5" fill="none"/>' +
      (a.strip ? '<path d="M32.6 27 L57 29 L57 32.4 L30.8 30.6 Z" fill="' + STRIPS[a.strip].hex + '"/>' : "") +
      (a.decal ? '<path transform="translate(42 46.5) scale(.95)" fill-rule="evenodd" d="' + DECAL_PATHS[a.decal] + '" fill="' + decalColour(a) + '" stroke="' + base + '" stroke-width="0.9"/>' : "") +
      numberArt(a, disc, base, fs) +
      (holo ? '<path d="M24 16L22 6L29 11L34 5.5L39 11L46 6L44 16Z" fill="#ffd400" stroke="#0d0e10" stroke-width="1.2"/>' : "") + "</g></svg>";
  }

  // ---------- the player's car: the helmet's shell, finish and pattern ----------
  var carCount = 0;
  function livery(node, code, userId) {
    var a = parseAvatar(code) || defaultAvatar(userId);
    var shell = BASES[a.base || 0];
    var accent = COLOURS[a.colour].hex;
    var body = shell.hex;
    if (!a.base) { body = accent; accent = "#f3f3f0"; }      // a charcoal car would vanish on the dark page
    var id = "lv" + (++carCount);
    var fill = shell.finish ? "url(#" + id + "f)" : body;
    node.style.setProperty("--car", body);
    node.style.setProperty("--car-accent", accent);
    var parts = node.querySelectorAll(".car-body");
    var clip = "";
    Array.prototype.forEach.call(parts, function (p) {
      p.style.fill = fill;
      clip += '<path d="' + p.getAttribute("d") + '"/>';
      if (shell.finish === "carbon") { p.style.stroke = "#8b939e"; p.style.strokeWidth = "2"; }
      if (shell.finish === "holo") { p.classList.add("av-holo"); }
    });
    var extra = node.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "g");
    extra.setAttribute("class", "car-livery");
    var finish = shell.finish ? finishFill(shell.finish, id + "f") : "";
    if (shell.finish === "carbon") { finish = finish.replace('patternUnits="userSpaceOnUse"', 'patternUnits="userSpaceOnUse" patternTransform="scale(5)"'); }
    // the helmet pattern (drawn in its 64 x 64 square) stretched along the engine cover and nose
    extra.innerHTML = "<defs>" + finish + '<clipPath id="' + id + 'c">' + clip + "</clipPath></defs>" +
      (shell.finish === "holo" ? "<style>@media (prefers-reduced-motion:no-preference){.av-holo{animation:av-holo 6s linear infinite}@keyframes av-holo{to{filter:hue-rotate(360deg)}}}</style>" : "") +
      '<g clip-path="url(#' + id + 'c)"><g transform="translate(20 44) scale(10.5 3.9)">' + patternShapes(a.pattern, accent) + "</g></g>";
    // above the body panels, below the stripe, cockpit and wheels
    var above = node.querySelector(".car-sheen");
    node.insertBefore(extra, above);
    return node;
  }

  window.LO_PROFILE = {
    LEVEL_CAP: LEVEL_CAP, RANKS: RANKS, PATTERNS: PATTERNS, COLOURS: COLOURS,
    BASES: BASES, VISORS: VISORS, STYLES: STYLES, randomAvatar: randomAvatar,
    xpForLevel: xpForLevel, levelFor: levelFor, tierFor: tierFor, rankFor: rankFor,
    badgeSvg: badgeSvg, avatarSvg: avatarSvg, parseAvatar: parseAvatar,
    buildCode: buildCode, defaultAvatar: defaultAvatar,
    NUMBER_SETS: NUMBER_SETS, PLACES: PLACES, TINTS: TINTS, PLATE_PATHS: PLATE_PATHS, DECAL_PATHS: DECAL_PATHS,
    numberColours: numberColours, decalColour: decalColour, inkOn: inkOn,
    BACKGROUNDS: BACKGROUNDS, STRIPS: STRIPS, PLATES: PLATES, DECALS: DECALS,
    livery: livery, UNLOCKS: UNLOCKS, RANK_REWARDS: RANK_REWARDS, EXTRA_REWARDS: EXTRA_REWARDS, rewardsBetween: rewardsBetween, unlockLevel: unlockLevel, itemName: itemName
  };
  window.LO_HELMET = window.LO_PROFILE;      // the Market page has its own LO_PROFILE (market-profile.js)
})();
