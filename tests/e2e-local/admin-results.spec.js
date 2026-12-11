// Lights Out: the Admin page, Results part (T12d1, LOCAL stack): access, tabs, and the life of a result in the browser:
// pending cards, score preview, approve (with its confirmation), edit, correct an approved result, reject, enter by hand,
// missing results, import log. One private test weekend; the tests find their own cards by its unique name because the
// page lists every pending result in the database. The weekend is dated far ahead so it is first in "missing results" (limit 20).
const { test, expect } = require("../fixtures/app");
const { Api } = require("../fixtures/api");
const db = require("../fixtures/local-db");
const p = require("../fixtures/predict");
const t = require("../fixtures/test-event");

test.describe.configure({ mode: "serial" });

let api;
let event;
let admin;
let alice;
let race;
let quali;
let sprint;
const LOG_TAG = "T12d1 log row";

test.beforeAll(async function () {
  api = await Api.create();
  event = t.createTestEvent("adm", {
    qualifying: "now() + interval '3 days'", race: "now() + interval '4 days'", sprint: "now() + interval '5 days'",
  });
  race = event.sessions.race;
  quali = event.sessions.qualifying;
  sprint = event.sessions.sprint;
  db.psql("update public.events set start_date = current_date + 400, end_date = current_date + 402 where id = " + db.literal(event.id));

  admin = await api.createMember("adm-admin");
  api.makeAdmin(admin.id);
  alice = await api.createMember("adm-alice");
  expect((await api.rpc("submit_prediction", { p_session_id: race, p_picks: t.RACE_PICKS }, alice.token)).status).toBeLessThan(300);
  expect((await api.rpc("submit_prediction", { p_session_id: quali, p_picks: t.QUALI_PICKS }, alice.token)).status).toBeLessThan(300);
  t.setStart(quali, "now() - interval '2 hours'"); // Qualifying and Race have started, so approval is allowed; the Sprint stays open
  t.setStart(race, "now() - interval '1 hour'");
  t.backdate([race], "3 hours"); // The race pick predates qualifying, so its preview is not reduced as a late entry

  t.enterResult(race, t.RACE_RESULT);
  t.enterResult(quali, t.QUALI_RESULT);
  t.enterResult(sprint, { top8: t.TOP8 });
});

test.afterAll(async function () {
  try { db.psql("delete from public.import_log where detail like " + db.literal(LOG_TAG + "%")); } catch (e) { /* leave it */ }
  t.deleteTestEvent(event);
  await api.dispose();
});

// ---------------------------------------------------------------- helpers
const pendingCard = function (page, type) {
  return page.locator("#pending-list section.admin-card").filter({
    has: page.getByRole("heading", { level: 3, name: event.name + " - " + type, exact: true }),
  });
};
const recentRow = function (page, type) { return page.locator("#recent-list .item-row").filter({ hasText: event.name + " - " + type }); };
const missingRow = function (page, type) { return page.locator("#missing-list .item-row").filter({ hasText: event.name + " - " + type }); };
const button = function (scope, name) { return scope.getByRole("button", { name: name, exact: true }); };
const message = function (page) { return page.locator("#admin-message"); };

async function openAdmin(page, context, user) {
  await p.loginAs(context, user);
  await page.goto("/admin.html");
  await expect(page.locator("#admin-panel")).toBeVisible();
}

// Clicks a button that opens a confirmation dialog, answers it, and returns the dialog's text.
async function clickConfirm(page, locator, accept) {
  let text = null;
  page.once("dialog", async function (d) {
    text = d.message();
    if (accept) { await d.accept(); } else { await d.dismiss(); }
  });
  await locator.click();
  await expect.poll(function () { return text; }).not.toBeNull();
  return text;
}

function statuses(session) {
  return db.psqlJson("select coalesce(json_agg(version::text || ':' || status order by version), '[]'::json) from public.results where session_id = " + db.literal(session));
}
function dataOf(session, version) {
  return db.psqlJson("select data from public.results where session_id = " + db.literal(session) + " and version = " + version);
}
function scoreOf(session, user) {
  return Number(db.psql("select points from public.scores where session_id = " + db.literal(session) + " and user_id = " + db.literal(user.id) + "::uuid"));
}

// ---------------------------------------------------------------- access
test.describe("who may open the Admin page", function () {
  test("a visitor who is not signed in is asked to sign in, and sees no panel", async function ({ page }) {
    await page.goto("/admin.html");
    await expect(page.locator("#gate-text")).toHaveText("Please sign in on the Account page.");
    await expect(page.locator("#admin-panel")).toBeHidden();
  });

  test("a player who is not an admin is turned away, and has no Admin link", async function ({ page, context }) {
    await p.loginAs(context, alice);
    await page.goto("/admin.html");
    await expect(page.locator("#gate-text")).toHaveText("This page is for administrators only.");
    await expect(page.locator("#admin-panel")).toBeHidden();
    await page.goto("/index.html");
    await page.waitForResponse(function (r) { return r.url().indexOf("rpc/is_admin") !== -1; });
    await expect(page.locator("#admin-link")).toBeHidden();
  });

  test("an admin gets the panel, and an Admin link that counts the waiting results", async function ({ page, context }) {
    await openAdmin(page, context, admin);
    await expect(page.locator("#gate")).toBeHidden();
    await page.goto("/index.html");
    await expect(page.locator("#admin-link")).toBeVisible();
    await expect(page.locator("#admin-link")).toHaveText(/^Admin \(\d+ pending\)$/);
  });
});

test.describe("the tabs", function () {
  test("seven tabs in order, one pane at a time, keyboard and link support, and a count on Results", async function ({ page, context }) {
    await openAdmin(page, context, admin);
    const tabs = page.locator(".at-tab");
    await expect(tabs).toHaveCount(7);
    expect(await tabs.evaluateAll(function (list) { return list.map(function (b) { return b.getAttribute("data-key"); }); }))
      .toEqual(["results", "check", "changes", "penalties", "corrections", "season", "log"]);
    for (const [key, label] of [["check", "Weekend check"], ["changes", "Driver changes"], ["penalties", "Grid penalties"],
      ["corrections", "Corrections"], ["season", "Season results"], ["log", "Import log"]]) {
      await expect(page.locator("#at-tab-" + key)).toHaveText(label);
    }
    await expect(page.locator("#at-tab-results")).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("#at-pane-results")).toBeVisible();
    await expect(page.locator("#at-pane-log")).toBeHidden();

    await page.locator("#at-tab-log").click();
    await expect(page.locator("#at-pane-log")).toBeVisible();
    await expect(page.locator("#at-pane-results")).toBeHidden();
    await expect(page.locator("#at-tab-log")).toHaveAttribute("aria-selected", "true");
    await expect(page).toHaveURL(/#log$/);

    await page.locator("#at-tab-log").focus();
    await page.keyboard.press("Home");
    await expect(page.locator("#at-pane-results")).toBeVisible();
    await page.keyboard.press("ArrowRight");
    await expect(page.locator("#at-pane-check")).toBeVisible();
    await expect(page.locator("#at-tab-check")).toHaveAttribute("aria-selected", "true");

    await page.goto("/admin.html#changes"); // a link straight to a tab
    await expect(page.locator("#at-pane-changes")).toBeVisible();
    await expect(page.locator("#at-pane-results")).toBeHidden();

    await page.goto("/admin.html"); // the number on the Results tab is the number of pending cards
    await expect(page.locator("#pending-list > *").first()).toBeVisible();
    await expect.poll(async function () {
      const cards = await page.locator("#pending-list > *").count();
      return (await page.locator(".at-badge").textContent()) === String(cards);
    }).toBe(true);
    await expect(page.locator("#at-tab-results")).toHaveAttribute("aria-label", /^Results, \d+ waiting for approval$/);
  });
});

// ---------------------------------------------------------------- pending results
test.describe("pending results", function () {
  test("a pending Race and Qualifying result show their data, their state and a score preview", async function ({ page, context }) {
    await openAdmin(page, context, admin);
    const r = pendingCard(page, "Race");
    await expect(r).toBeVisible();
    const badges = r.locator(".badges .badge");
    await expect(badges).toHaveText(["Version 1", "Source: e2e", "Predictions locked", "1 prediction(s) will be scored"]);
    await expect(r.locator(".result-block h4")).toHaveText(["Top 8 finish", "Fastest lap", "DNF drivers (0)", "Real starting grid (top 8)"]);
    await expect(r.locator(".result-block", { hasText: "Top 8 finish" }).locator("li")).toHaveCount(8);
    await expect(r.locator(".result-block", { hasText: "Top 8 finish" }).locator("li").first()).toHaveText(/^NOR - /);
    await expect(r.locator(".result-block", { hasText: "DNF drivers" }).locator("p")).toHaveText("None");
    await expect(r.locator("details summary").first()).toHaveText("Score preview if approved (1 player(s))");
    await expect(r.locator(".preview-table tr")).toHaveCount(1);
    await expect(r.locator(".preview-table tr")).toContainText(alice.displayName);
    await expect(r.locator(".preview-table tr")).toContainText("65 pts"); // a perfect Race prediction
    await expect(button(r, "Approve")).toBeEnabled();

    const q = pendingCard(page, "Qualifying");
    await expect(q.locator(".result-block h4")).toHaveText(["Reached Q3 (order)", "Out in Q2", "Out in Q1"]);
    await expect(q.locator(".preview-table tr")).toContainText("62 pts"); // a perfect Qualifying prediction
  });

  test("a result for a session that has not started cannot be approved yet, but can be edited or rejected", async function ({ page, context }) {
    await openAdmin(page, context, admin);
    const s = pendingCard(page, "Sprint");
    await expect(s).toBeVisible();
    await expect(s.locator(".badges .badge")).toContainText(["Predictions still open: approval is blocked", "0 prediction(s) will be scored"]);
    await expect(button(s, "Approve")).toBeDisabled();
    await expect(button(s, "Edit")).toBeEnabled();
    await expect(button(s, "Reject")).toBeEnabled();
    await expect(s.locator("details summary").first()).toHaveText("Score preview if approved (0 player(s))");
    await expect(s.locator("details").first()).toContainText("Nobody made a prediction for this session.");

    await button(s, "Edit").click(); // the editor opens with the current top 8, and Cancel closes it
    await expect(s.locator(".editor h4").first()).toHaveText("Edit this result (saved as a new pending version)");
    await expect(s.locator(".editor").getByLabel("P1", { exact: true })).toHaveValue(t.TOP8[0]);
    await button(s.locator(".editor"), "Cancel").click();
    await expect(s.locator(".editor")).toHaveCount(0);
  });

  test("editing keeps the old version, refuses mistakes, and saves a new pending version with a new preview", async function ({ page, context }) {
    await openAdmin(page, context, admin);
    const r = pendingCard(page, "Race");
    await button(r, "Edit").click();
    const ed = r.locator(".editor");
    await expect(ed.locator("h4").first()).toHaveText("Edit this result (saved as a new pending version)");
    for (let i = 0; i < 8; i++) {
      await expect(ed.getByLabel("P" + (i + 1), { exact: true })).toHaveValue(t.TOP8[i]);
    }
    await expect(ed.getByLabel("Fastest lap", { exact: true })).toHaveValue(t.D("nor"));
    await expect(ed.getByLabel("Grid 1", { exact: true })).toHaveValue(t.TOP8[0]);

    // a driver cannot be chosen twice, and a finisher cannot be a DNF
    await expect(ed.getByLabel("P2", { exact: true }).locator('option[value="' + t.TOP8[0] + '"]')).toBeDisabled();
    await expect(ed.getByLabel(/^NOR - /)).toBeDisabled();
    await ed.getByLabel(/^SAI - /).check();
    await expect(ed.getByText("DNF count: 1")).toBeVisible();
    await ed.getByLabel(/^SAI - /).uncheck();
    await expect(ed.getByText("DNF count: 0")).toBeVisible();

    // an unfinished form is refused with a clear message
    await ed.getByLabel("P8", { exact: true }).selectOption("");
    await button(ed, "Save as new pending version").click();
    await expect(ed.locator(".editor-message.error")).toHaveText("Please fill in all 8 finishing positions.");
    await ed.getByLabel("P8", { exact: true }).selectOption(t.TOP8[7]);

    await ed.getByLabel("Fastest lap", { exact: true }).selectOption(t.D("pia"));
    await button(ed, "Save as new pending version").click();
    await expect(message(page)).toHaveText("Saved as a new pending result. Review it below, then approve it.");
    await expect(message(page)).toHaveClass(/\bok\b/);

    const v2 = pendingCard(page, "Race");
    await expect(v2).toHaveCount(1); // the first version was replaced, not duplicated
    await expect(v2.locator(".badges .badge")).toContainText(["Version 2", "Source: manual-edit", "Entered or edited by an admin"]);
    await expect(v2.locator(".preview-table tr")).toContainText("62 pts"); // alice picked Norris for the fastest lap: 3 points less
    expect(statuses(race)).toEqual(["1:superseded", "2:pending"]);
    expect(dataOf(race, 2).fastest_lap).toBe(t.D("pia"));
  });

  test("approving asks first, does nothing if cancelled, then scores the player and moves the result to the approved list", async function ({ page, context }) {
    await openAdmin(page, context, admin);
    const r = pendingCard(page, "Race");
    const asked = await clickConfirm(page, button(r, "Approve"), false);
    expect(asked).toBe("Approve this Race result for " + event.name + "?\nPoints will be calculated and the leaderboard will update.");
    await expect(r).toBeVisible();
    expect(statuses(race)).toEqual(["1:superseded", "2:pending"]);

    await clickConfirm(page, button(r, "Approve"), true);
    await expect(message(page)).toHaveText("Approved. Scores were recalculated.");
    await expect(message(page)).toHaveClass(/\bok\b/);
    await expect(pendingCard(page, "Race")).toHaveCount(0);
    expect(statuses(race)).toEqual(["1:superseded", "2:approved"]);
    expect(scoreOf(race, alice)).toBe(62);
    const row = recentRow(page, "Race");
    await expect(row).toContainText("(version 2), approved");
    await expect(row).toContainText("by " + admin.displayName);
  });

  test("an approved result can be corrected: a new pending version waits, the approved one stays in force until approved", async function ({ page, context }) {
    await openAdmin(page, context, admin);
    const row = recentRow(page, "Race");
    await button(row, "Correct").click();
    const ed = row.locator(".editor");
    await expect(ed.locator("h4").first()).toHaveText(
      "Correct this approved result (saved as a new pending version; the current one stays in force until you approve it)");
    await expect(ed.getByLabel("Fastest lap", { exact: true })).toHaveValue(t.D("pia"));
    await ed.getByLabel("Fastest lap", { exact: true }).selectOption(t.D("nor"));
    await button(ed, "Save correction as pending").click();
    await expect(message(page)).toHaveText("Saved as a new pending result. Review it below, then approve it.");

    const v3 = pendingCard(page, "Race");
    await expect(v3.locator(".badges .badge")).toContainText(["Version 3", "Replaces approved version 2 (different data)"]);
    await expect(v3.locator("details summary", { hasText: "Show the currently approved result" })).toHaveText("Show the currently approved result (version 2)");
    expect(statuses(race)).toEqual(["1:superseded", "2:approved", "3:pending"]);
    expect(scoreOf(race, alice), "the approved version is still in force").toBe(62);

    await clickConfirm(page, button(v3, "Approve"), true);
    await expect(message(page)).toHaveText("Approved. Scores were recalculated.");
    expect(statuses(race)).toEqual(["1:superseded", "2:superseded", "3:approved"]);
    expect(scoreOf(race, alice)).toBe(65);
    await expect(recentRow(page, "Race")).toContainText("(version 3), approved");
  });

  test("rejecting asks first and discards the result; the session is then listed as missing", async function ({ page, context }) {
    await openAdmin(page, context, admin);
    const q = pendingCard(page, "Qualifying");
    const asked = await clickConfirm(page, button(q, "Reject"), true);
    expect(asked).toBe("Reject this Qualifying result for " + event.name + "?\nIt will be discarded and will not count.");
    await expect(message(page)).toHaveText("Rejected.");
    await expect(pendingCard(page, "Qualifying")).toHaveCount(0);
    expect(statuses(quali)).toEqual(["1:rejected"]);
    await expect(page.locator("#missing-empty")).toBeHidden();
    await expect(missingRow(page, "Qualifying")).toBeVisible();
    await expect(button(missingRow(page, "Qualifying"), "Enter result")).toBeVisible();
    await expect(missingRow(page, "Race")).toHaveCount(0); // it has an approved result
  });

  test("a missing result can be entered by hand: 16 positions, Q1 filled in automatically, saved as a pending result", async function ({ page, context }) {
    await openAdmin(page, context, admin);
    const row = missingRow(page, "Qualifying");
    await button(row, "Enter result").click();
    const ed = row.locator(".editor");
    await expect(ed.locator("h4").first()).toHaveText("Enter the result by hand (saved as a pending result)");

    await button(ed, "Save as pending result").click(); // nothing chosen yet
    await expect(ed.locator(".editor-message.error")).toHaveText("Please fill in all 16 positions.");

    for (let i = 0; i < 10; i++) { await ed.getByLabel("Q3 P" + (i + 1), { exact: true }).selectOption(t.QUALI_RESULT.q3_order[i]); }
    for (let i = 0; i < 6; i++) { await ed.getByLabel("Out in Q2 #" + (i + 1), { exact: true }).selectOption(t.QUALI_RESULT.q2_out[i]); }
    await expect(ed.getByText("Out in Q1 (6, filled in automatically): PER, PIA, RUS, SAI, STR, VER")).toBeVisible();
    await button(ed, "Save as pending result").click();
    await expect(message(page)).toHaveText("Saved as a new pending result. Review it below, then approve it.");

    const q = pendingCard(page, "Qualifying");
    await expect(q.locator(".badges .badge")).toContainText(["Version 2", "Source: manual", "Entered or edited by an admin"]);
    expect(statuses(quali)).toEqual(["1:rejected", "2:pending"]);
    expect(dataOf(quali, 2)).toEqual(t.QUALI_RESULT);
    await expect(missingRow(page, "Qualifying")).toHaveCount(0); // a pending result means it is no longer missing
  });
});

// ---------------------------------------------------------------- import log
test.describe("the import log", function () {
  test("the latest imports are listed with long details shortened, and Refresh brings in new ones", async function ({ page, context }) {
    await openAdmin(page, context, admin);
    const long = LOG_TAG + " " + "x".repeat(200);
    db.psql("insert into public.import_log (season, event_id, session_type, action, detail) values (2026, null, 'race', 'created_pending', " + db.literal(long) + ")");
    const before = await page.locator("#updated").textContent();
    await page.waitForTimeout(1100); // so the "Updated" clock visibly moves
    await button(page, "Refresh").click();
    await expect(page.locator("#updated")).not.toHaveText(before);

    await page.locator("#at-tab-log").click();
    const first = page.locator("#log-body tr").first(); // newest first
    await expect(first.locator("td").nth(2)).toHaveText("race");
    await expect(first.locator("td").nth(3)).toHaveText("created_pending");
    await expect(first.locator("td").nth(4)).toHaveText(long.slice(0, 140) + "...");
    await expect(first.locator("td").nth(4)).toHaveAttribute("title", long);
  });
});