// Lights Out: the leaderboard page in the browser (T11b, against the LOCAL Supabase stack).
// standings.js adds up scores itself in the browser, while the database has its own `leaderboard` and `player_xp` views.
// Each test makes a brand-new made-up group member, opens the real page, and checks that what the page shows (points, rank,
// order, "behind the leader", Move, level and rank badge) equals what the database says. Nothing is written except that member.
// The comparisons run inside toPass(): they re-open the page and re-read the database if the numbers changed in between
// (other test files may score their own throw-away events at the same time).
const { test, expect } = require("../fixtures/app");
const { Api } = require("../fixtures/api");
const p = require("../fixtures/predict"); // loginAs
const { loadProfile } = require("../fixtures/load-profile");

const profile = loadProfile();
let api;

test.beforeAll(async function () { api = await Api.create(); });
test.afterAll(async function () { await api.dispose(); });

async function dbGet(user, table, query) {
  const res = await api.get(table, query, user.token);
  expect(res.status, table + ": " + JSON.stringify(res.body)).toBe(200);
  return res.body;
}

async function openBoard(page, user) {
  await page.goto("/leaderboard.html");
  await expect(page.locator('#standings li.standing[data-id="' + user.id + '"]')).toBeVisible();
}

// Every row on the page, as plain data. data-points holds the final number (the visible one counts up).
async function pageRows(page) {
  return page.locator("#standings li.standing").evaluateAll(function (items) {
    return items.map(function (li) {
      function text(selector) { const n = li.querySelector(selector); return n ? n.textContent : null; }
      const badge = li.querySelector(".nb svg");
      const move = li.querySelector(".move");
      return {
        id: li.getAttribute("data-id"),
        rank: Number(text(".pos")),
        points: Number(li.querySelector(".points").getAttribute("data-points")),
        name: text(".n"),
        level: text(".lv"),
        sub: text(".sub"),
        badge: badge ? badge.getAttribute("aria-label") : null,
        moveClass: move ? move.className : null,
        moveText: move ? move.textContent : null,
        me: li.classList.contains("is-me"),
      };
    });
  });
}

async function newMember(context, label) {
  const user = await api.createMember(label);
  await p.loginAs(context, user);
  return user;
}

test.describe("who may see the leaderboard", function () {
  test("a visitor who is not signed in is asked to sign in", async function ({ page }) {
    await page.goto("/leaderboard.html");
    await expect(page.locator("#gate")).toBeVisible();
    await expect(page.locator("#gate-text")).toHaveText("Please sign in on the Account page to see the leaderboard.");
    await expect(page.locator("#board-panel")).toBeHidden();
  });

  test("a signed-in player who has not joined the group is asked to join first", async function ({ page, context }) {
    const user = await api.signUp("nogroup");
    await p.loginAs(context, user);
    await page.goto("/leaderboard.html");
    await expect(page.locator("#gate-text")).toHaveText("Join the friends group on the Account page first.");
    await expect(page.locator("#board-panel")).toBeHidden();
  });
});

test.describe("the standings equal the database", function () {
  test("points, rank, order and gap of every scored player equal the database leaderboard", async function ({ page, context }) {
    const user = await newMember(context, "board");
    await expect(async function () {
      await openBoard(page, user);
      await expect(page.locator("#season-select")).toHaveValue("2026");
      const board = await dbGet(user, "leaderboard", "select=user_id,display_name,total_points&season=eq.2026");
      const rows = await pageRows(page);
      expect(board.length, "the seed has scored players").toBeGreaterThanOrEqual(3);

      const byId = {};
      rows.forEach(function (r) { byId[r.id] = r; });
      const scored = board.map(function (b) { return { id: b.user_id, name: b.display_name, points: b.total_points }; })
        .sort(function (a, b) { return b.points - a.points || (a.name < b.name ? -1 : 1); });

      scored.forEach(function (e) {
        const row = byId[e.id];
        expect(row, e.name + " is on the page").toBeTruthy();
        expect([row.name, row.points]).toEqual([e.name, e.points]);
        const ahead = scored.filter(function (o) { return o.points > e.points; }).length;
        expect(row.rank, e.name + ": rank").toBe(ahead + 1);
        const gap = scored[0].points - e.points;
        expect(row.sub, e.name + ": gap text").toBe(ahead === 0 ? "Leader" : gap + " behind the leader");
      });

      // Scored players come first, in the database's order (most points first, ties by name); everybody else has 0.
      const scoredIds = new Set(scored.map(function (e) { return e.id; }));
      expect(rows.filter(function (r) { return scoredIds.has(r.id); }).map(function (r) { return r.id; }))
        .toEqual(scored.map(function (e) { return e.id; }));
      rows.filter(function (r) { return !scoredIds.has(r.id); }).forEach(function (r) {
        expect([r.name, r.points]).toEqual([r.name, 0]);
      });

      // The new member is on the board, marked as "you", with no points yet.
      const me = byId[user.id];
      expect([me.me, me.points, me.name]).toEqual([true, 0, user.displayName]);
    }).toPass({ timeout: 20000 });
    await expect(page.locator("li.standing.is-me .you")).toHaveText("(you)");
  });

  test("the Move column equals the change since the previous weekend, worked out from the scores table", async function ({ page, context }) {
    const user = await newMember(context, "move");
    await expect(async function () {
      await openBoard(page, user);
      const rows = await pageRows(page);

      // Independent calculation: weekend totals per player from the raw scores, weekends in start-date order.
      const scores = await dbGet(user, "scores", "select=user_id,session_id,points");
      const sessionIds = Array.from(new Set(scores.map(function (s) { return s.session_id; })));
      const sessions = sessionIds.length === 0 ? [] : await dbGet(user, "sessions", "select=id,event_id&id=in.(" + sessionIds.join(",") + ")");
      const eventIds = Array.from(new Set(sessions.map(function (s) { return s.event_id; })));
      const events = eventIds.length === 0 ? [] : await dbGet(user, "events",
        "select=id,start_date&season=eq.2026&id=in.(" + eventIds.join(",") + ")&order=start_date.asc");
      const eventOf = {};
      sessions.forEach(function (s) { eventOf[s.id] = s.event_id; });
      const perEvent = {};
      scores.forEach(function (sc) {
        const ev = eventOf[sc.session_id];
        if (!events.some(function (e) { return e.id === ev; })) { return; }
        perEvent[ev] = perEvent[ev] || {};
        perEvent[ev][sc.user_id] = (perEvent[ev][sc.user_id] || 0) + sc.points;
      });
      expect(events.length, "the seed has at least two scored weekends").toBeGreaterThanOrEqual(2);
      const last = events.slice(-2);
      test.skip(last[0].start_date === last[1].start_date, "the last two weekends start on the same day, so their order is not defined");

      const previous = events.slice(0, -1);
      const before = {};
      rows.forEach(function (r) {
        before[r.id] = previous.reduce(function (sum, e) { return sum + ((perEvent[e.id] || {})[r.id] || 0); }, 0);
      });
      rows.forEach(function (r) {
        const previousRank = 1 + rows.filter(function (o) { return before[o.id] > before[r.id]; }).length;
        const move = previousRank - r.rank;
        const expected = move === 0 ? ["move same", "\u2013"] : move > 0 ? ["move up", String(move)] : ["move down", String(-move)];
        expect([r.name, r.moveClass, r.moveText]).toEqual([r.name, expected[0], expected[1]]);
      });
    }).toPass({ timeout: 20000 });
  });
});

test.describe("levels and ranks on the board", function () {
  test("each player's level and rank badge are those of their XP in the database", async function ({ page, context }) {
    const user = await newMember(context, "levels");
    await expect(async function () {
      await openBoard(page, user);
      const xpRows = await dbGet(user, "player_xp", "select=user_id,xp");
      const rows = await pageRows(page);
      const xpOf = {};
      xpRows.forEach(function (x) { xpOf[x.user_id] = x.xp; });
      let compared = 0;
      let withXp = 0;
      rows.forEach(function (r) {
        if (xpOf[r.id] === undefined) { return; } // a member created after the database was read
        const level = profile.levelFor(xpOf[r.id]).level;
        expect([r.name, r.level]).toEqual([r.name, "LV " + level]);
        expect([r.name, r.badge]).toEqual([r.name, profile.RANKS[profile.tierFor(level)].name + " rank"]);
        compared++;
        if (xpOf[r.id] > 0) { withXp++; }
      });
      expect(compared).toBeGreaterThanOrEqual(3);
      expect(withXp, "the seeded players have XP").toBeGreaterThanOrEqual(3);
    }).toPass({ timeout: 20000 });
  });
});

test.describe("the page itself", function () {
  test("tapping a row opens the breakdown, and the weekends add up to the row's points", async function ({ page, context }) {
    const user = await newMember(context, "detail");
    await openBoard(page, user);
    const first = page.locator("#standings li.standing").first();
    const id = await first.getAttribute("data-id");
    await expect(first.locator("button.standing-row")).toHaveAttribute("aria-expanded", "false");
    await expect(first.locator(".detail")).toBeHidden();
    await first.locator("button.standing-row").click();
    await expect(first.locator("button.standing-row")).toHaveAttribute("aria-expanded", "true");
    await expect(first.locator(".detail")).toBeVisible();
    const texts = await first.locator(".detail .w-points").allTextContents();
    expect(texts.length).toBeGreaterThanOrEqual(1);
    const sum = texts.reduce(function (total, t) { return total + Number(/^(\d+) points/.exec(t)[1]); }, 0);
    expect(sum).toBe(Number(await first.locator(".points").getAttribute("data-points")));
    await expect(first.locator("a.sc-link")).toHaveAttribute("href", "scorecard.html?player=" + id);
    await first.locator("button.standing-row").click();
    await expect(first.locator(".detail")).toBeHidden();
  });

  test("the season list offers the rehearsal season", async function ({ page, context }) {
    const user = await newMember(context, "season");
    await openBoard(page, user);
    await expect(page.locator("#season-field")).toBeVisible();
    await expect(page.locator("#season-select option", { hasText: "2026 season (rehearsal)" })).toHaveCount(1);
  });
});