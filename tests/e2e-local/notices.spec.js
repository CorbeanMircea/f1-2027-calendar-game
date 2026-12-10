// Lights Out: the notifications card on the Predictions page and the unread badge in the navigation (T12c, LOCAL stack).
// Most tests put notices straight into the database for a made-up player (so every kind of notice can be checked word for word);
// one test uses the real admin functions (a driver change and a grid penalty) to prove they reach the player's card.
// The test weekend is private; it is retired afterwards because substitutions and penalties are append-only.
const { test, expect } = require("../fixtures/app");
const { Api } = require("../fixtures/api");
const db = require("../fixtures/local-db");
const p = require("../fixtures/predict");
const t = require("../fixtures/test-event");
const w = require("../fixtures/weekend");

test.describe.configure({ mode: "serial" });

let api;
let event;
let admin;
let alice;
let bob;
let reserve;

const TOP8_WITH_STR = t.TOP8.slice(0, 7).concat([t.D("str")]);
const RACE_WITH_STR = Object.assign({}, t.RACE_PICKS, { top8: TOP8_WITH_STR });

test.beforeAll(async function () {
  api = await Api.create();
  // An open weekend, so the Predictions page shows its session view (where the notices card lives).
  event = t.createTestEvent("nt", { qualifying: "now() + interval '3 days'", race: "now() + interval '4 days'" });
  admin = await api.createMember("nt-admin");
  api.makeAdmin(admin.id);
  alice = await api.createMember("nt-alice");
  bob = await api.createMember("nt-bob");
  reserve = w.newReserve();

  expect((await api.rpc("submit_prediction", { p_session_id: event.sessions.race, p_picks: RACE_WITH_STR }, alice.token)).status).toBeLessThan(300);
  expect((await api.rpc("submit_prediction", { p_session_id: event.sessions.qualifying, p_picks: t.QUALI_PICKS }, alice.token)).status).toBeLessThan(300);
  const sub = await w.registerSubstitution(api, admin, event, "str", reserve, [event.sessions.qualifying, event.sessions.race]);
  expect(sub.status, JSON.stringify(sub.body)).toBe(200);
  const pen = await w.registerPenalty(api, admin, event.sessions.race, "ver");
  expect(pen.status, JSON.stringify(pen.body)).toBe(200);
});

test.afterAll(async function () {
  w.retireTestEvent(event);
  await api.dispose();
});

// ---------------------------------------------------------------- helpers
const KEEP = "Your saved prediction stays saved and still counts, whatever you decide.";
const PEN = "A grid penalty changes the starting grid only. Your prediction and the scoring are not affected.";
const GP = "Bahrain Grand Prix";
const STR = { code: "STR", name: "Lance Stroll" };
const ZZR = { code: "ZZR", name: "Reserve ZZR" };
const VER = { code: "VER", name: "Max Verstappen" };

const card = function (page) { return page.locator("#notices-card"); };
const items = function (page) { return page.locator("#nt-list .nt-item"); };
const badge = function (page) { return page.locator('.lo-nav a[href="predict.html"] .lo-badge'); };
const gotIt = function (page) { return page.getByRole("button", { name: "Got it" }); };

function isNoticesRequest(r) {
  return r.url().indexOf("/rest/v1/player_notifications") !== -1 && r.url().indexOf("order=created_at") !== -1;
}

async function openPredict(page, context, user) {
  await p.loginAs(context, user);
  const loaded = page.waitForResponse(isNoticesRequest);
  await page.goto("/predict.html");
  await loaded;
}

function settle(page) { // lets the page act on what it has just loaded
  return page.evaluate(function () { return new Promise(function (resolve) { setTimeout(resolve, 400); }); });
}

function addNotice(user, kind, payload, minutesAgo) {
  db.psql("insert into public.player_notifications (user_id, kind, source_id, payload, created_at, read_at) values (" +
    [db.literal(user.id) + "::uuid", db.literal(kind), "gen_random_uuid()", db.literal(JSON.stringify(payload)) + "::jsonb",
      "now() - interval '" + minutesAgo + " minutes'", "null"].join(", ") + ")");
}

function readCount(user) {
  return Number(db.psql("select count(*) from public.player_notifications where user_id = " + db.literal(user.id) + "::uuid and read_at is not null"));
}

// Every kind of notice, newest first, with the exact title and text the player should read.
const KINDS = [
  { kind: "substitution",
    payload: { grand_prix: GP, out: STR, in: ZZR, sessions: ["qualifying", "race"], your_sessions: ["race"] },
    title: "Driver change: " + GP,
    body: "STR Lance Stroll is replaced by ZZR Reserve ZZR for the Qualifying and Race. You saved a prediction for the Race. " + KEEP },
  { kind: "substitution",
    payload: { grand_prix: GP, out: STR, in: ZZR, sessions: ["sprint"] },
    title: "Driver change: " + GP,
    body: "STR Lance Stroll is replaced by ZZR Reserve ZZR for the Sprint. " + KEEP },
  { kind: "substitution_reverted",
    payload: { grand_prix: GP, out: STR, in: ZZR, sessions: ["race"], reason: "Driver is fit again", your_sessions: ["race"] },
    title: "Driver change reverted: " + GP,
    body: "The replacement of STR Lance Stroll by ZZR Reserve ZZR was reverted for the Race. Reason: Driver is fit again. You saved a prediction for the Race. " + KEEP },
  { kind: "grid_penalty",
    payload: { grand_prix: GP, session: "race", driver: VER, penalty: { type: "places", places: 5, original_position: 2, adjusted_position: 7, reason: "Unsafe release" } },
    title: "Grid penalty: " + GP + " (Race)",
    body: "VER Max Verstappen: 5-place grid penalty (from P2 to P7). Unsafe release. " + PEN },
  { kind: "grid_penalty",
    payload: { grand_prix: GP, session: "race", driver: VER, penalty: { type: "pit_lane", adjusted_position: 20 } },
    title: "Grid penalty: " + GP + " (Race)",
    body: "VER Max Verstappen: pit-lane start (starts P20). " + PEN },
  { kind: "grid_penalty",
    payload: { grand_prix: GP, session: "race", driver: VER, penalty: { type: "back_of_grid" } },
    title: "Grid penalty: " + GP + " (Race)",
    body: "VER Max Verstappen: start from the back of the grid. " + PEN },
  { kind: "grid_penalty_revoked",
    payload: { grand_prix: GP, session: "race", driver: VER, penalty: { type: "pit_lane" }, reason: "Stewards reviewed" },
    title: "Grid penalty withdrawn: " + GP + " (Race)",
    body: "The penalty for VER Max Verstappen (pit-lane start) was withdrawn. Reason: Stewards reviewed. " + PEN },
  { kind: "grid_penalty_updated",
    payload: { grand_prix: GP, session: "race", driver: VER,
      penalty: { type: "places", places: 10, original_position: 2, adjusted_position: 12, reason: "Second offence" },
      previous: { type: "places", places: 5, original_position: 2, adjusted_position: 7 } },
    title: "Grid penalty corrected: " + GP + " (Race)",
    body: "VER Max Verstappen now has: 10-place grid penalty (from P2 to P12). Before: 5-place grid penalty (from P2 to P7). Second offence. " + PEN },
  { kind: "prediction_corrected",
    payload: { grand_prix: GP, session: "qualifying", reason: "Typing error", points_before: 10, points_after: 25 },
    title: "Prediction corrected: " + GP + " (Qualifying)",
    body: "An administrator corrected your Qualifying prediction. This was not a change made by you. Reason: Typing error. " +
      "Your score for this session changed from 10 to 25 points. Your original submission is kept in the history." },
  { kind: "prediction_corrected",
    payload: { grand_prix: GP, session: "race", reverted: true, reason: "Back to the original" },
    title: "Prediction restored: " + GP + " (Race)",
    body: "An administrator restored your original Race prediction. Reason: Back to the original. Your original submission is kept in the history." },
];

function threeNotices(user) {
  addNotice(user, "substitution", KINDS[0].payload, 1);
  addNotice(user, "grid_penalty", KINDS[3].payload, 2);
  addNotice(user, "prediction_corrected", KINDS[8].payload, 3);
}

// ---------------------------------------------------------------- tests
test.describe("the notifications card", function () {
  test("a player with no notices sees no card and no badge, and other players' notices stay private", async function ({ page, context }) {
    const reader = await api.createMember("nt-none");
    const other = await api.createMember("nt-other");
    addNotice(other, "substitution", KINDS[0].payload, 5);
    await openPredict(page, context, reader);
    await settle(page);
    await expect(card(page)).toBeHidden();
    await expect(badge(page)).toHaveCount(0);
  });

  test("every kind of notice is worded as designed, newest first, with a count and a capped badge", async function ({ page, context }) {
    const user = await api.createMember("nt-kinds");
    KINDS.forEach(function (k, i) { addNotice(user, k.kind, k.payload, i + 1); }); // index 0 is the newest
    await openPredict(page, context, user);

    await expect(card(page)).toBeVisible();
    await expect(page.locator("#nt-count")).toHaveText("(10 new)");
    await expect(page.locator("#nt-all")).toBeVisible();
    await expect(page.locator("#nt-more")).toBeHidden();
    await expect(items(page)).toHaveCount(10);
    for (let i = 0; i < KINDS.length; i++) {
      const item = items(page).nth(i);
      await expect(item.locator(".nt-title"), "title " + i).toHaveText(KINDS[i].title);
      await expect(item.locator(".nt-body"), "body " + i).toHaveText(KINDS[i].body);
      await expect(item.locator(".nt-meta")).toHaveText(/^Registered /);
    }
    await expect(badge(page)).toHaveText("9+");
    await expect(badge(page)).toHaveAttribute("aria-label", "10 new notifications");
  });

  test("'Got it' reads one notice at a time; the earlier ones can be shown and hidden; it stays read after a reload", async function ({ page, context }) {
    const user = await api.createMember("nt-gotit");
    threeNotices(user);
    await openPredict(page, context, user);

    await expect(page.locator("#nt-count")).toHaveText("(3 new)");
    await expect(page.locator("#nt-all")).toBeVisible();
    await expect(page.locator("#nt-more")).toBeHidden();
    await expect(badge(page)).toHaveText("3");
    await expect(badge(page)).toHaveAttribute("aria-label", "3 new notifications");

    await gotIt(page).first().click();
    await expect(items(page)).toHaveCount(2);
    await expect(page.locator("#nt-count")).toHaveText("(2 new)");
    await expect(page.locator("#nt-all")).toBeVisible();
    await expect(page.locator("#nt-more")).toHaveText("Show earlier notifications (1)");
    await expect(badge(page)).toHaveText("2");
    expect(readCount(user)).toBe(1);

    await gotIt(page).first().click();
    await expect(items(page)).toHaveCount(1);
    await expect(page.locator("#nt-count")).toHaveText("(1 new)");
    await expect(page.locator("#nt-all")).toBeHidden(); // "Mark all" is only offered for two or more
    await expect(page.locator("#nt-more")).toHaveText("Show earlier notifications (2)");
    await expect(badge(page)).toHaveText("1");
    await expect(badge(page)).toHaveAttribute("aria-label", "1 new notification");
    expect(readCount(user)).toBe(2);

    await page.locator("#nt-more").click();
    await expect(items(page)).toHaveCount(3);
    await expect(page.locator("#nt-list .nt-item.is-read")).toHaveCount(2);
    await expect(gotIt(page)).toHaveCount(1); // read notices have no button
    await expect(page.locator("#nt-more")).toHaveText("Hide earlier notifications");
    await page.locator("#nt-more").click();
    await expect(items(page)).toHaveCount(1);

    await openPredict(page, context, user); // reload: the read state is stored, not just on screen
    await expect(page.locator("#nt-count")).toHaveText("(1 new)");
    await expect(items(page)).toHaveCount(1);
    await expect(page.locator("#nt-more")).toHaveText("Show earlier notifications (2)");
  });

  test("'Mark all' reads everything, hides the card and the badge, and stays that way after a reload", async function ({ page, context }) {
    const user = await api.createMember("nt-markall");
    threeNotices(user);
    await openPredict(page, context, user);
    await expect(items(page)).toHaveCount(3);

    await page.locator("#nt-all").click();
    await expect(card(page)).toBeHidden();
    await expect(badge(page)).toHaveCount(0);
    expect(readCount(user)).toBe(3);

    await openPredict(page, context, user);
    await settle(page);
    await expect(card(page)).toBeHidden();
    await expect(badge(page)).toHaveCount(0);
  });

  test("a real driver change and grid penalty, registered by an admin, reach the player who saved a prediction and nobody else", async function ({ page, context }) {
    await openPredict(page, context, alice);
    await expect(card(page)).toBeVisible();
    await expect(page.locator("#nt-count")).toHaveText("(2 new)");
    await expect(items(page)).toHaveCount(2);
    await expect(badge(page)).toHaveText("2");

    const newest = items(page).nth(0); // the penalty was registered last
    await expect(newest.locator(".nt-title")).toHaveText(/^Grid penalty: .+ \(Race\)$/);
    await expect(newest.locator(".nt-body")).toContainText("VER Max Verstappen: 5-place grid penalty (from P2 to P7). Unsafe release.");
    await expect(newest.locator(".nt-body")).toContainText(PEN);

    const driverChange = items(page).nth(1);
    await expect(driverChange.locator(".nt-title")).toHaveText(/^Driver change: /);
    await expect(driverChange.locator(".nt-body")).toContainText("STR Lance Stroll is replaced by " + reserve.code + " Reserve " + reserve.code + " for the");
    await expect(driverChange.locator(".nt-body")).toContainText("You saved a prediction for the");
    await expect(driverChange.locator(".nt-body")).toContainText(KEEP);

    // Bob saved nothing, so he is told nothing.
    const bobPage = await context.newPage();
    await context.clearCookies();
    await p.loginAs(context, bob);
    const loaded = bobPage.waitForResponse(isNoticesRequest);
    await bobPage.goto("/predict.html");
    await loaded;
    await settle(bobPage);
    await expect(card(bobPage)).toBeHidden();
    await expect(badge(bobPage)).toHaveCount(0);
  });
});

test.describe("reaching the notifications", function () {
  // PROBE. The page hides the notifications card in the Season picks view, and switches to that view by itself when no session
  // is open and the Season picks card is showing. This test fakes exactly that state (the page is told there is no open session
  // and that the next season's picks are not open yet) and asks: can the player still read the unread notice?
  test("with no open session and the Season picks card showing, an unread notice can still be read", async function ({ page, context }) {
    const user = await api.createMember("nt-nosession");
    addNotice(user, "substitution", KINDS[0].payload, 1);
    await page.route(/\/rest\/v1\/prediction_windows/, function (route) {
      return route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
    });
    await page.route(/\/rest\/v1\/season_prediction_windows/, function (route) {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([
        { season: 2099, drivers_loaded: false, lock_at: null, late_lock_at: null, is_open: false, late_open: false }]) });
    });
    await openPredict(page, context, user);

    // the situation this test is about:
    await expect(page.locator(".pl-season-item")).toHaveCount(1);
    await expect(page.locator("#pl")).toHaveAttribute("data-view", "season");
    await expect(badge(page)).toHaveText("1"); // the player is told there is something new...
    // ...so it must be possible to read it:
    await expect(card(page)).toBeVisible();
    await expect(items(page)).toHaveCount(1);
  });
});