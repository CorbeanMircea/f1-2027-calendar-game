// Lights Out: unit tests of lo-profile.js (T11a): levels, ranks, rank badges and avatar codes.
// Level and rank are worked out ONLY in the browser (the database stores lifetime points and the avatar code),
// so these tests pin them. The avatar code format is also enforced by the database (migration 019: constraint
// profiles_avatar_format and function set_avatar); the parity tests read that pattern from the migration file so the
// two cannot drift apart unnoticed. No browser, no network, no database.
const fs = require("fs");
const path = require("path");
const { test, expect } = require("@playwright/test");
const { loadProfile } = require("../fixtures/load-profile");

const profile = loadProfile();

// The avatar patterns used by the database (migration 019: the constraint and set_avatar).
function databasePatterns() {
  const sql = fs.readFileSync(path.join(__dirname, "..", "..", "supabase", "049_more_patterns.sql"), "utf8");
  const found = [];
  const re = /~ '(\^p[^']*)'/g;
  let m;
  while ((m = re.exec(sql)) !== null) { found.push(m[1]); }
  return found;
}

// ---------------------------------------------------------------- Levels
test.describe("levels", function () {
  test("level 1 needs no XP and the first levels follow 100 x (n-1)^1.6", function () {
    expect(profile.xpForLevel(1)).toBe(0);
    expect(profile.xpForLevel(0)).toBe(0);
    expect(profile.xpForLevel(-3)).toBe(0);
    // 100 x 1, 100 x 2^1.6, 100 x 3^1.6, 100 x 4^1.6, each rounded (calculated by hand)
    expect([2, 3, 4, 5].map(function (n) { return profile.xpForLevel(n); })).toEqual([100, 303, 580, 919]);
  });

  test("every level needs more XP than the one before, in whole numbers", function () {
    for (let n = 2; n <= profile.LEVEL_CAP; n++) {
      expect(Number.isInteger(profile.xpForLevel(n))).toBe(true);
      expect(profile.xpForLevel(n)).toBeGreaterThan(profile.xpForLevel(n - 1));
    }
  });

  test("the published formula holds for every level up to the cap of 50", function () {
    expect(profile.LEVEL_CAP).toBe(50);
    for (let n = 2; n <= 50; n++) {
      expect(profile.xpForLevel(n)).toBe(Math.round(100 * Math.pow(n - 1, 1.6)));
    }
  });

  test("a new player has 0 XP, is level 1 and needs 100 XP for the next level", function () {
    expect(profile.levelFor(0)).toEqual({
      xp: 0, level: 1, floor: 0, ceil: 100, into: 0, toNext: 100, progress: 0, maxed: false,
    });
  });

  test("exactly the XP for a level reaches it, one point less does not", function () {
    for (let n = 2; n <= 50; n++) {
      expect(profile.levelFor(profile.xpForLevel(n)).level).toBe(n);
      expect(profile.levelFor(profile.xpForLevel(n) - 1).level).toBe(n - 1);
    }
  });

  test("progress inside a level: 450 XP is level 3, 147 of 277 points in", function () {
    const r = profile.levelFor(450);
    expect([r.level, r.floor, r.ceil, r.into, r.toNext, r.maxed]).toEqual([3, 303, 580, 147, 130, false]);
    expect(r.progress).toBeCloseTo(147 / 277, 10);
  });

  test("level 50 is the cap: no next level, full progress, and more XP changes nothing", function () {
    const atCap = profile.levelFor(profile.xpForLevel(50));
    expect([atCap.level, atCap.maxed, atCap.toNext, atCap.progress, atCap.into]).toEqual([50, true, 0, 1, 0]);
    expect(atCap.floor).toBe(atCap.ceil);
    const beyond = profile.levelFor(1000000);
    expect([beyond.level, beyond.maxed, beyond.toNext, beyond.progress]).toEqual([50, true, 0, 1]);
    expect(beyond.into).toBe(1000000 - atCap.floor);
  });

  test("odd input never breaks it: negative, missing or non-numeric XP counts as 0", function () {
    [-5, NaN, undefined, null, "abc", {}].forEach(function (bad) {
      const r = profile.levelFor(bad);
      expect([r.xp, r.level]).toEqual([0, 1]);
    });
    expect(profile.levelFor("310").level).toBe(3);
    expect(profile.levelFor(130.9).xp).toBe(130);
  });

  test("the level never goes down as XP grows and rises one level at a time", function () {
    const last = profile.xpForLevel(profile.LEVEL_CAP) + 50;
    const problems = [];
    let previous = profile.levelFor(0).level;
    for (let xp = 1; xp <= last; xp++) {
      const level = profile.levelFor(xp).level;
      if (level < previous || level > previous + 1) { problems.push(xp + ": " + previous + " -> " + level); }
      previous = level;
    }
    expect(previous).toBe(50);
    expect(problems).toEqual([]);
  });
});

// ---------------------------------------------------------------- Ranks
test.describe("ranks", function () {
  test("the rank ladder is Rookie, Midfielder, Points Finisher, Podium Regular, Race Winner, Champion, Legend", function () {
    expect(profile.RANKS).toEqual([
      { name: "Rookie", from: 1 }, { name: "Midfielder", from: 4 }, { name: "Points Finisher", from: 8 },
      { name: "Podium Regular", from: 12 }, { name: "Race Winner", from: 18 }, { name: "Champion", from: 25 },
      { name: "Legend", from: 35 },
    ]);
  });

  test("each rank starts exactly at its level and the one before it belongs to the previous rank", function () {
    const table = [[1, 0], [3, 0], [4, 1], [7, 1], [8, 2], [11, 2], [12, 3], [17, 3], [18, 4], [24, 4],
      [25, 5], [34, 5], [35, 6], [50, 6]];
    table.forEach(function (row) { expect([row[0], profile.tierFor(row[0])]).toEqual(row); });
    expect(profile.tierFor(0)).toBe(0);
  });

  test("rankFor names the rank and the next one, and the top rank has none", function () {
    expect(profile.rankFor(3)).toEqual({ tier: 0, name: "Rookie", nextName: "Midfielder", nextFrom: 4 });
    expect(profile.rankFor(34)).toEqual({ tier: 5, name: "Champion", nextName: "Legend", nextFrom: 35 });
    expect(profile.rankFor(50)).toEqual({ tier: 6, name: "Legend", nextName: null, nextFrom: null });
  });
});

// ---------------------------------------------------------------- Rank badges
test.describe("rank badges", function () {
  test("there is one badge per rank, labelled with the rank name, all different", function () {
    const all = profile.RANKS.map(function (rank, tier) {
      const svg = profile.badgeSvg(tier);
      expect(svg.startsWith("<svg")).toBe(true);
      expect(svg.endsWith("</svg>")).toBe(true);
      expect(svg).toContain('aria-label="' + rank.name + ' rank"');
      return svg;
    });
    expect(new Set(all).size).toBe(7);
  });

  test("the size argument sets the width and keeps the 48 x 56 proportions", function () {
    expect(profile.badgeSvg(0)).toContain('width="48" height="56"');
    expect(profile.badgeSvg(0, 24)).toContain('width="24" height="28"');
  });

  test("a tier outside 0 to 6 is clamped to the nearest rank", function () {
    expect(profile.badgeSvg(99)).toContain('aria-label="Legend rank"');
    expect(profile.badgeSvg(-4)).toContain('aria-label="Rookie rank"');
  });
});

// ---------------------------------------------------------------- Avatar codes
test.describe("avatar codes", function () {
  test("the palettes have exactly as many entries as the database accepts", function () {
    expect([profile.PATTERNS.length, profile.COLOURS.length, profile.BASES.length, profile.VISORS.length,
      profile.STYLES.length]).toEqual([23, 20, 14, 5, 3]);
  });

  test("a short code uses the defaults and a long code sets everything", function () {
    expect(profile.parseAvatar("p3-c5-n27")).toEqual({ pattern: 3, colour: 5, base: 0, visor: 0, style: 0, number: 27 });
    expect(profile.parseAvatar("p11-c9-b2-v3-s1-n99")).toEqual({ pattern: 11, colour: 9, base: 2, visor: 3, style: 1, number: 99 });
  });

  test("buildCode always writes the long form and parses back to the same avatar", function () {
    expect(profile.buildCode({ pattern: 3, colour: 5, base: 0, visor: 1, style: 0, number: 27 })).toBe("p3-c5-b0-v1-s0-n27");
    expect(profile.buildCode({ pattern: 3, colour: 5, number: 27 })).toBe("p3-c5-b0-v0-s0-n27");
    [{ pattern: 0, colour: 0, base: 0, visor: 0, style: 0, number: 1 },
      { pattern: 11, colour: 9, base: 9, visor: 3, style: 2, number: 99 },
      { pattern: 6, colour: 4, base: 7, visor: 2, style: 1, number: 10 }].forEach(function (a) {
      expect(profile.parseAvatar(profile.buildCode(a))).toEqual(a);
    });
  });

  test("codes that are malformed or out of range are rejected", function () {
    ["", "hello", "P3-c5-n27", "p23-c0-n1", "p0-c20-n1", "p0-c0-n0", "p0-c0-n100", "p0-c0-b14-v0-s0-n1",
      "p0-c0-b0-v5-s0-n1", "p0-c0-b0-v0-s3-n1", "p0-c0-b0-v0-n1", " p0-c0-n1", "p0-c0-n1 ", "p-1-c0-n1"].forEach(function (code) {
      expect([code, profile.parseAvatar(code)]).toEqual([code, null]);
    });
    expect(profile.parseAvatar(null)).toBeNull();
    expect(profile.parseAvatar(undefined)).toBeNull();
  });

  test("the browser and the database accept and refuse the same codes (pattern read from migration 019)", function () {
    const found = databasePatterns();
    expect(found.length).toBe(2); // the table constraint and set_avatar
    expect(found[0]).toBe(found[1]);
    const db = new RegExp(found[0]);
    ["p0-c0-n1", "p11-c9-n99", "p3-c5-n27", "p3-c5-b0-v1-s0-n27", "p11-c9-b9-v3-s2-n99",
      "p23-c0-n1", "p0-c20-n1", "p0-c0-n0", "p0-c0-n100", "p0-c0-b14-v0-s0-n1", "p0-c0-b0-v5-s0-n1",
      "p0-c0-b0-v0-s3-n1", "p0-c0-b0-v0-n1", "P3-c5-n27", " p0-c0-n1", "p0-c0-n1 ", "p-1-c0-n1", "hello"].forEach(function (code) {
      expect([code, profile.parseAvatar(code) !== null]).toEqual([code, db.test(code)]);
    });
  });

  test("every code the builder can write is accepted by both, and one step past any limit is refused by both", function () {
    const db = new RegExp(databasePatterns()[0]);
    const problems = [];
    for (let pattern = 0; pattern <= 11; pattern++) {
      for (let colour = 0; colour <= 19; colour++) {
        for (let base = 0; base <= 9; base++) {
          for (let visor = 0; visor <= 3; visor++) {
            for (let style = 0; style <= 2; style++) {
              [1, 9, 10, 99].forEach(function (number) {
                const code = profile.buildCode({ pattern: pattern, colour: colour, base: base, visor: visor, style: style, number: number });
                const back = profile.parseAvatar(code);
                if (!db.test(code) || !back || back.pattern !== pattern || back.colour !== colour || back.base !== base ||
                  back.visor !== visor || back.style !== style || back.number !== number) {
                  problems.push(code);
                }
              });
            }
          }
        }
      }
    }
    expect(problems).toEqual([]);

    const top = { pattern: 14, colour: 19, base: 13, visor: 4, style: 2, number: 99 };
    [["pattern", 23], ["colour", 20], ["base", 14], ["visor", 5], ["style", 3], ["number", 0], ["number", 100]].forEach(function (past) {
      const a = Object.assign({}, top);
      a[past[0]] = past[1];
      const code = profile.buildCode(a);
      expect([past[0], past[1], profile.parseAvatar(code), db.test(code)]).toEqual([past[0], past[1], null, false]);
    });
  });

  test("a player without a chosen avatar gets a stable, valid default", function () {
    const codes = new Set();
    for (let i = 0; i < 60; i++) {
      const id = "user-" + i;
      const a = profile.defaultAvatar(id);
      expect(profile.defaultAvatar(id)).toEqual(a);
      expect(profile.parseAvatar(profile.buildCode(a))).toEqual(a);
      expect(a.base + a.visor + a.style).toBe(0);
      expect(a.colour).toBeLessThan(8);
      codes.add(profile.buildCode(a));
    }
    expect(codes.size).toBeGreaterThanOrEqual(20);
    expect(profile.defaultAvatar(undefined)).toEqual(profile.defaultAvatar("player"));
    expect(profile.defaultAvatar("")).toEqual(profile.defaultAvatar("player"));
  });

  test("random avatars are always valid and never put a yellow pattern on a yellow shell", function () {
    for (let i = 0; i < 2000; i++) {
      const a = profile.randomAvatar();
      expect(profile.parseAvatar(profile.buildCode(a))).toEqual(a);
      expect(a.colour === 0 && a.base === 2).toBe(false);
    }
  });
});

// ---------------------------------------------------------------- Avatar pictures
test.describe("avatar pictures", function () {
  test("the picture shows the racing number, honours the size, and falls back to the player's default", function () {
    const svg = profile.avatarSvg("p3-c5-n27");
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain('viewBox="0 0 64 64"');
    expect(svg).toContain('width="64" height="64"');
    expect(svg).toContain('aria-label="Helmet avatar, number 27"');
    expect(profile.avatarSvg("p3-c5-n27", 40)).toContain('width="40" height="40"');
    expect(profile.avatarSvg({ pattern: 0, colour: 0, base: 0, visor: 0, style: 0, number: 7 })).toContain('number 7"');
    const fallback = profile.defaultAvatar("user-1");
    expect(profile.avatarSvg("garbage", 64, "user-1")).toContain('number ' + fallback.number + '"');
  });

  test("all 23 patterns draw something different, and every picture gets its own clip path id", function () {
    const shapes = new Set();
    for (let p = 0; p < profile.PATTERNS.length; p++) {
      const svg = profile.avatarSvg({ pattern: p, colour: 1, base: 0, visor: 0, style: 0, number: 5 });
      shapes.add(svg.replace(/av\d+/g, "av"));
    }
    expect(shapes.size).toBe(23);
    const first = /clipPath id="(av\d+)"/.exec(profile.avatarSvg("p0-c0-n1"));
    const second = /clipPath id="(av\d+)"/.exec(profile.avatarSvg("p0-c0-n1"));
    expect(first[1]).not.toBe(second[1]);
  });
});

test("every ordinary level unlocks one collectible, and the database holds the same list", function () {
  const levels = profile.UNLOCKS.map((u) => u.level);
  const expected = [];
  for (let l = 2; l <= 50; l++) { if (![4, 8, 12, 18, 25, 35].includes(l)) { expected.push(l); } }
  expect(levels).toEqual(expected);
  const sql = fs.readFileSync(path.join(__dirname, "..", "..", "supabase", "046_avatar_rewards.sql"), "utf8");
  const rows = [...sql.matchAll(/\('([cgtrd])',(\d+),(\d+)\)/g)].map((m) => [m[1], Number(m[2]), Number(m[3])]);
  expect(rows).toEqual(profile.UNLOCKS.map((u) => [u.slot, u.index, u.level]));
});

test("reward items round-trip through the avatar code, and the database accepts them", function () {
  const db = new RegExp(databasePatterns()[0]);
  const a = { pattern: 2, colour: 19, base: 1, visor: 0, style: 0, number: 7, background: 10, strip: 8, plate: 6, decal: 9 };
  const code = profile.buildCode(a);
  expect(db.test(code)).toBe(true);
  expect(profile.parseAvatar(code)).toEqual(a);
  for (const bad of ["p0-c0-n1-g11-t0-r0-d0", "p0-c0-n1-g0-t9-r0-d0", "p0-c0-n1-g0-t0-r7-d0", "p0-c05-n1"]) {
    expect([bad, profile.parseAvatar(bad), db.test(bad)]).toEqual([bad, null, false]);
  }
});

test("each rank promotion has a major reward, and the database holds the same list", function () {
  expect([...new Set(profile.RANK_REWARDS.map((u) => u.level))]).toEqual(profile.RANKS.slice(1).map((r) => r.from));
  const sql = fs.readFileSync(path.join(__dirname, "..", "..", "supabase", "049_more_patterns.sql"), "utf8");
  const rows = [...sql.matchAll(/\('([bpvf])',(\d+),(\d+)\)/g)].map((m) => [m[1], Number(m[2]), Number(m[3])]);
  expect(rows.filter((r) => !(r[0] === "p" && r[1] >= 15))).toEqual(profile.RANK_REWARDS.map((u) => [u.slot, u.index, u.level]));
  expect(profile.rewardsBetween(1, 50).length).toBe(profile.UNLOCKS.length + profile.RANK_REWARDS.length + profile.EXTRA_REWARDS.length);
});

test("number design, position and decal colour survive the avatar code, and old codes are unchanged", () => {
  const old = "p1-c10-b0-v0-s0-n27";
  expect(profile.buildCode(profile.parseAvatar(old))).toBe(old);
  const code = old + "-g0-t0-r0-d0-f6-w1-k2";
  expect(profile.buildCode(profile.parseAvatar(code))).toBe(code);
  expect(profile.parseAvatar(old + "-g0-t0-r0-d0-f7-w0-k0")).toBeNull();
  expect(profile.unlockLevel("design", 6)).toBe(35);
  expect(profile.unlockLevel("place", 1)).toBe(1);
});

test("each extra pattern has an unlock level, and the database holds the same list", () => {
  const sql = require("fs").readFileSync(require("path").join(__dirname, "../../supabase/049_more_patterns.sql"), "utf8");
  for (const u of profile.EXTRA_REWARDS) {
    expect(sql).toContain(`('p',${u.index},${u.level})`);
    expect(profile.unlockLevel("pattern", u.index)).toBe(u.level);
  }
  expect(profile.EXTRA_REWARDS.map((u) => u.index)).toEqual([15, 16, 17, 18, 19, 20, 21, 22]);
});
