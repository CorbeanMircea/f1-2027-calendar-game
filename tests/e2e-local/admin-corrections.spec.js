// Lights Out: the Admin "Prediction corrections" tab (T12d3, LOCAL stack), through the real forms.
// One private weekend: Qualifying and Race have started (a Race result is approved, a Qualifying result is not), the Sprint is still
// open. Two players saved predictions. Corrections are append-only, so the weekend is retired (cancelled) afterwards. The weekend is
// dated just under a week ahead so it is first in the page's list of recent weekends (that list shows the latest 15).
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
let to; // a driver who is in nobody's Race picks, used as the replacement driver
let quali;
let race;
let sprint;
let bobRacePicks;

test.beforeAll(async function () {
  api = await Api.create();
  event = t.createTestEvent("crx", {
    sprint: "now() + interval '4 days'", qualifying: "now() + interval '2 days'", race: "now() + interval '3 days'",
  });
  quali = event.sessions.qualifying;
  race = event.sessions.race;
  sprint = event.sessions.sprint;
  db.psql("update public.events set start_date = current_date + 6, end_date = current_date + 8 where id = " + db.literal(event.id));

  const all = db.psql("select string_agg(id, ',' order by code) from public.drivers where season = 2026 and is_active").split(",");
  const absent = all.filter(function (id) { return JSON.stringify(t.RACE_PICKS).indexOf('"' + id + '"') === -1; });
  expect(absent.length, "some active driver is in nobody's Race picks").toBeGreaterThanOrEqual(1);
  to = absent[0];
  bobRacePicks = Object.assign({}, t.RACE_PICKS, { fastest_lap: to }); // Bob already has the replacement driver (as his fastest lap)

  admin = await api.createMember("crx-admin");
  api.makeAdmin(admin.id);
  alice = await api.createMember("crx-alice");
  bob = await api.createMember("crx-bob");
  for (const [user, picks] of [[alice, t.RACE_PICKS], [bob, bobRacePicks]]) {
    expect((await api.rpc("submit_prediction", { p_session_id: race, p_picks: picks }, user.token)).status).toBeLessThan(300);
    expect((await api.rpc("submit_prediction", { p_session_id: quali, p_picks: t.QUALI_PICKS }, user.token)).status).toBeLessThan(300);
  }
  t.setStart(quali, "now() - interval '2 hours'"); // Qualifying and Race have started; the Sprint stays open
  t.setStart(race, "now() - interval '1 hour'");
  t.backdate([race], "3 hours"); // The race predictions predate qualifying and keep their full score
  const result = t.enterResult(race, t.RACE_RESULT);
  const approved = await api.rpc("admin_approve_result", { p_result_id: result }, admin.token);
  expect(approved.status, JSON.stringify(approved.body)).toBeLessThan(300);
});

test.afterAll(async function () {
  w.retireTestEvent(event);
  await api.dispose();
});

// ---------------------------------------------------------------- helpers
const codeOf = function (id) { return id.replace(/^2026-/, "").toUpperCase(); };
const codes = function (ids) { return ids.map(codeOf).join(", "); };
const button = function (scope, name) { return scope.getByRole("button", { name: name, exact: true }); };
const pane = function (page) { return page.locator("#corrections-admin"); };
const message = function (page) { return page.locator("#corrections-message"); };
const playerCard = function (page, user) { return pane(page).locator(".dc-preview .dc-card").filter({ hasText: user.displayName }); };
const historyCard = function (page, user, suffix) {
  return page.locator("#corrections-list .dc-card").filter({ hasText: event.name + " - " + suffix }).filter({ hasText: user.displayName });
};

async function openCorrections(page, context) {
  await p.loginAs(context, admin);
  await page.goto("/admin.html");
  await expect(page.locator("#admin-panel")).toBeVisible();
  await page.locator("#at-tab-corrections").click();
  await expect(page.locator("#at-pane-corrections")).toBeVisible();
}

async function showPredictions(page, sessionId) {
  await expect(page.locator('#cr-event option[value="' + event.id + '"]')).toHaveCount(1);
  await page.locator("#cr-event").selectOption(event.id);
  await expect(page.locator('#cr-session option[value="' + sessionId + '"]')).toHaveCount(1);
  await page.locator("#cr-session").selectOption(sessionId);
  await button(pane(page), "Show the saved predictions").click();
  await expect(pane(page).locator(".dc-preview h3")).toHaveText("3. Saved predictions");
}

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

function picksOf(user, session) {
  return db.psqlJson("select picks from public.predictions where user_id = " + db.literal(user.id) + "::uuid and session_id = " + db.literal(session));
}
function createdAt(user, session) {
  return db.psql("select created_at from public.predictions where user_id = " + db.literal(user.id) + "::uuid and session_id = " + db.literal(session));
}
function scoreOf(session, user) {
  return Number(db.psql("select points from public.scores where session_id = " + db.literal(session) + " and user_id = " + db.literal(user.id) + "::uuid"));
}
function countWhere(table, where) { return Number(db.psql("select count(*) from public." + table + " where " + where)); }
function notices(user, kind) {
  return countWhere("player_notifications", "user_id = " + db.literal(user.id) + "::uuid and kind = " + db.literal(kind));
}

// ---------------------------------------------------------------- tests
test.describe("choosing what to correct", function () {
  test("the form asks for a weekend and a session, and a session that is still open cannot be corrected", async function ({ page, context }) {
    await openCorrections(page, context);
    await expect(page.locator("#cr-session")).toHaveText(/Choose a Grand Prix first/);
    await button(pane(page), "Show the saved predictions").click();
    await expect(message(page)).toHaveText("Choose the Grand Prix and the session.");

    await expect(page.locator('#cr-event option[value="' + event.id + '"]')).toHaveCount(1);
    await page.locator("#cr-event").selectOption(event.id);
    await expect(page.locator("#cr-session option")).toHaveText(["Choose a session", "Sprint", "Qualifying", "Race"]);

    await page.locator("#cr-session").selectOption(sprint);
    await button(pane(page), "Show the saved predictions").click();
    await expect(pane(page).locator(".dc-summary")).toHaveText(event.name + " - Sprint");
    await expect(pane(page).locator(".dc-preview .editor-message.error")).toHaveText(
      "Predictions are still open for this session, so players can still edit their own. A correction is only possible after they close.");
    await expect(pane(page).locator(".dc-preview .dc-card")).toHaveCount(0);
  });

  test("a closed session lists everybody who saved a prediction, and says whether a result will rescore them", async function ({ page, context }) {
    await openCorrections(page, context);
    await showPredictions(page, quali);
    await expect(pane(page).locator(".dc-summary")).toHaveText(event.name + " - Qualifying");
    await expect(pane(page).locator(".dc-preview .step-hint").first()).toHaveText(
      "This session has no approved result yet: the corrected picks are scored when the result is approved. " +
      "The player's submission time is never changed and his original picks are kept in the history.");
    await expect(playerCard(page, alice)).toHaveCount(1);
    await expect(playerCard(page, bob)).toHaveCount(1);
    await expect(playerCard(page, alice).locator(".dc-meta")).toContainText("Saved ");
    await expect(playerCard(page, alice).locator(".dc-meta")).not.toContainText(" pts");
    await expect(button(playerCard(page, alice), "Correct this prediction")).toBeVisible();

    await page.locator("#cr-session").selectOption(race); // a Race with an approved result shows each player's score
    await button(pane(page), "Show the saved predictions").click();
    await expect(pane(page).locator(".dc-preview .step-hint").first()).toContainText(
      "This session has an approved result: the corrected player's score is recalculated (only theirs).");
    await expect(playerCard(page, alice).locator(".dc-meta")).toContainText("· 65 pts");
    await expect(playerCard(page, bob).locator(".dc-meta")).toContainText("· 62 pts"); // his fastest lap was another driver
  });
});

test.describe("correcting one player's prediction", function () {
  const swapped = function () {
    const q3 = t.QUALI_PICKS.q3_order.slice();
    q3[0] = t.QUALI_PICKS.q3_order[1];
    q3[1] = t.QUALI_PICKS.q3_order[0];
    return q3;
  };
  let submittedAt;

  test("the editor shows the saved picks, refuses 'no change' and a short reason, and asks before saving", async function ({ page, context }) {
    submittedAt = createdAt(alice, quali);
    await openCorrections(page, context);
    await showPredictions(page, quali);
    const card = playerCard(page, alice);
    await button(card, "Correct this prediction").click();

    for (let i = 0; i < 6; i++) { await expect(card.getByLabel("Out in Q1 #" + (i + 1), { exact: true })).toHaveValue(t.QUALI_PICKS.q1_out[i]); }
    for (let i = 0; i < 6; i++) { await expect(card.getByLabel("Out in Q2 #" + (i + 1), { exact: true })).toHaveValue(t.QUALI_PICKS.q2_out[i]); }
    for (let i = 0; i < 10; i++) { await expect(card.getByLabel("Q3 P" + (i + 1), { exact: true })).toHaveValue(t.QUALI_PICKS.q3_order[i]); }
    await expect(card.locator("select")).toHaveCount(22);

    await button(card, "Review the change").click();
    await expect(message(page)).toHaveText("Nothing was changed.");

    await card.getByLabel("Q3 P1", { exact: true }).selectOption(t.QUALI_PICKS.q3_order[1]); // swap the first two of the final order
    await card.getByLabel("Q3 P2", { exact: true }).selectOption(t.QUALI_PICKS.q3_order[0]);
    await button(card, "Review the change").click();
    await expect(card.locator(".dc-revert-box .dc-log")).toHaveText([
      "Change for " + alice.displayName + ":",
      "Q3 P1: " + codeOf(t.QUALI_PICKS.q3_order[0]) + " → " + codeOf(t.QUALI_PICKS.q3_order[1]),
      "Q3 P2: " + codeOf(t.QUALI_PICKS.q3_order[1]) + " → " + codeOf(t.QUALI_PICKS.q3_order[0]),
    ]);
    await expect(card.getByLabel("Related change (optional)")).toHaveValue("");

    await button(card, "Confirm correction").click();
    await expect(message(page)).toHaveText("A reason of at least three characters is required.");
    await card.getByLabel("Reason for the correction").fill("Typo in the saved picks");
    const asked = await clickConfirm(page, button(card, "Confirm correction"), false);
    expect(asked).toBe("Correct 1 prediction?\n\n" + event.name + " - Qualifying\n\n" +
      "The player's submission time is not changed. Each corrected player is notified, and only his score for this session is recalculated.");
    expect(picksOf(alice, quali).q3_order).toEqual(t.QUALI_PICKS.q3_order); // cancelled: nothing changed
    expect(countWhere("prediction_corrections", "session_id = " + db.literal(quali))).toBe(0);

    await clickConfirm(page, button(card, "Confirm correction"), true);
    await expect(message(page)).toHaveText("Corrected 1 prediction. Scores recalculated for those players only.");
    await expect(message(page)).toHaveClass(/\bok\b/);
    await expect(playerCard(page, alice).locator(".dc-chip")).toHaveText("Corrected by an admin");
    await expect(playerCard(page, bob).locator(".dc-chip")).toHaveCount(0);

    expect(picksOf(alice, quali).q3_order).toEqual(swapped());
    expect(picksOf(bob, quali).q3_order, "nobody else is touched").toEqual(t.QUALI_PICKS.q3_order);
    expect(createdAt(alice, quali), "the player's own submission time never changes").toBe(submittedAt);
    expect(notices(alice, "prediction_corrected")).toBe(1);
    expect(notices(bob, "prediction_corrected")).toBe(0);
  });

  test("the history shows who, when, why and the picks before and after, and the correction can be reverted", async function ({ page, context }) {
    await openCorrections(page, context);
    const card = historyCard(page, alice, "Qualifying");
    await expect(card).toHaveCount(1);
    await expect(card.locator("strong")).toHaveText(event.name + " - Qualifying: " + alice.displayName);
    await expect(card.locator(".dc-meta").first()).toContainText("by " + admin.displayName + " · Typo in the saved picks");
    await expect(card.locator(".dc-meta").nth(1)).toContainText("No approved result yet · Player's own submission: ");
    await expect(card.locator(".dc-chip")).toHaveText("In force");
    await expect(card.locator("details summary")).toHaveText("Picks before and after");
    const q = t.QUALI_PICKS;
    await expect(card.locator(".dc-log").nth(0)).toHaveText(
      "Before: Out first: " + codes(q.q1_out) + ". Out second: " + codes(q.q2_out) + ". Final order: " + codes(q.q3_order) + ".");
    await expect(card.locator(".dc-log").nth(1)).toHaveText(
      "After: Out first: " + codes(q.q1_out) + ". Out second: " + codes(q.q2_out) + ". Final order: " + codes(swapped()) + ".");

    await button(card, "Revert").click();
    await expect(card.locator(".dc-revert-box .step-hint")).toContainText("Only the latest correction still in force can be reverted.");
    await button(card, "Confirm revert").click();
    await expect(message(page)).toHaveText("A reason of at least three characters is required.");
    await card.getByLabel("Reason", { exact: true }).fill("The saved picks were right");
    const asked = await clickConfirm(page, button(card, "Confirm revert"), false);
    expect(asked).toBe("Revert this correction?\n\nThe player is notified and his score for this session is recalculated.");
    expect(picksOf(alice, quali).q3_order).toEqual(swapped()); // cancelled

    await clickConfirm(page, button(card, "Confirm revert"), true);
    await expect(message(page)).toHaveText("Correction reverted. The player's score for this session was recalculated.");
    expect(picksOf(alice, quali)).toEqual(t.QUALI_PICKS);
    expect(countWhere("prediction_corrections", "session_id = " + db.literal(quali))).toBe(2); // the correction and its revert: nothing is deleted
    expect(notices(alice, "prediction_corrected")).toBe(2); // the revert is announced too

    const entries = page.locator("#corrections-list .dc-card").filter({ hasText: event.name + " - Qualifying" });
    await expect(entries).toHaveCount(2);
    await expect(entries.first().locator("strong")).toHaveText(event.name + " - Qualifying: " + alice.displayName + " (revert)");
    await expect(entries.first().locator(".dc-meta").first()).toContainText("Reverted ");
    await expect(entries.nth(1).locator(".dc-chip")).toHaveText("Reverted");
    await expect(button(entries.nth(1), "Revert")).toHaveCount(0);
  });

});

test.describe("a session with an approved result", function () {
  test("a correction rescores only that player, and the history shows the score before and after", async function ({ page, context }) {
    const bobBefore = scoreOf(race, bob);
    expect(scoreOf(race, alice)).toBe(65);
    await openCorrections(page, context);
    await showPredictions(page, race);
    const card = playerCard(page, alice);
    await button(card, "Correct this prediction").click();
    await expect(card.getByLabel("Fastest lap", { exact: true })).toHaveValue(t.RACE_PICKS.fastest_lap);
    for (let i = 0; i < 8; i++) { await expect(card.getByLabel("P" + (i + 1), { exact: true })).toHaveValue(t.RACE_PICKS.top8[i]); }

    await card.getByLabel("Fastest lap", { exact: true }).selectOption(t.D("pia"));
    await button(card, "Review the change").click();
    await expect(card.locator(".dc-revert-box .dc-log")).toHaveText([
      "Change for " + alice.displayName + ":", "Fastest lap: " + codeOf(t.RACE_PICKS.fastest_lap) + " → PIA"]);
    await card.getByLabel("Reason for the correction").fill("Wrong fastest lap saved");
    await clickConfirm(page, button(card, "Confirm correction"), true);
    await expect(message(page)).toHaveText("Corrected 1 prediction. Scores recalculated for those players only.");

    expect(scoreOf(race, alice), "the 3 fastest-lap points are gone").toBe(62);
    expect(scoreOf(race, bob), "nobody else is rescored").toBe(bobBefore);
    const entry = historyCard(page, alice, "Race");
    await expect(entry).toHaveCount(1);
    await expect(entry.locator(".dc-meta").nth(1)).toContainText("Score: 65 → 62 · Player's own submission: ");
  });

  test("a driver can be replaced in several predictions at once; a player who already has the replacement is skipped", async function ({ page, context }) {
    const from = t.RACE_PICKS.top8[7];
    const aliceBefore = picksOf(alice, race);
    const bobBefore = picksOf(bob, race);
    await openCorrections(page, context);
    await showPredictions(page, race);

    const bulk = pane(page).locator("details.dc-details").filter({ hasText: "Replace a driver in several players' predictions at once" });
    await bulk.locator("summary").click();
    await expect(bulk.locator("select#cr-from")).toBeVisible();
    await bulk.locator("select#cr-from").selectOption(from);
    await bulk.locator("select#cr-to").selectOption(to);

    const labels = bulk.locator("label.dc-radio");
    await expect(labels).toHaveCount(2);
    await expect(labels.filter({ hasText: alice.displayName }).locator("input")).toBeChecked();
    await expect(labels.filter({ hasText: bob.displayName })).toContainText("(skipped: already has " + codeOf(to) + ")");
    await expect(labels.filter({ hasText: bob.displayName }).locator("input")).toBeDisabled();

    await button(bulk, "Review").click();
    await expect(bulk.locator(".dc-revert-box .dc-revert-box .dc-log").first()).toHaveText(alice.displayName + ": " + codeOf(from) + " → " + codeOf(to));
    await bulk.getByLabel("Reason for the correction").fill("Replacement after a withdrawal");
    await clickConfirm(page, button(bulk, "Confirm correction"), true);
    await expect(message(page)).toHaveText("Corrected 1 prediction. Scores recalculated for those players only.");

    const after = picksOf(alice, race);
    expect(after.top8[7], "the withdrawn driver is replaced by his replacement").toBe(to);
    expect(after.top8.slice(0, 7)).toEqual(aliceBefore.top8.slice(0, 7));
    expect(picksOf(bob, race), "the skipped player keeps his picks").toEqual(bobBefore);
  });

  test("'Refresh' clears the working area and starts the form again", async function ({ page, context }) {
    await openCorrections(page, context);
    await showPredictions(page, race);
    await page.locator("#corrections-refresh").click();
    await expect(page.locator("#cr-event")).toHaveValue("");
    await expect(pane(page).locator(".dc-preview")).toBeEmpty();
    await expect(message(page)).toHaveText("");
  });
});