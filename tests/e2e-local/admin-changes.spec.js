// Lights Out: the Admin page, Driver changes and Grid penalties (T12d2, LOCAL stack), through the real forms.
// One private weekend with a Sprint that has already taken place, and a Qualifying and Race still to come. The player has saved
// Qualifying and Race predictions, so "1 player was notified" is the expected count. Substitutions and penalties are append-only,
// so the weekend is retired (cancelled) afterwards, and a new reserve driver stays in the local database until db:fresh.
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
let reserve;

test.beforeAll(async function () {
  api = await Api.create();
  event = t.createTestEvent("admc", {
    sprint: "now() - interval '1 day'", qualifying: "now() + interval '3 days'", race: "now() + interval '4 days'",
  });
  admin = await api.createMember("admc-admin");
  api.makeAdmin(admin.id);
  alice = await api.createMember("admc-alice");
  expect((await api.rpc("submit_prediction", { p_session_id: event.sessions.qualifying, p_picks: t.QUALI_PICKS }, alice.token)).status).toBeLessThan(300);
  expect((await api.rpc("submit_prediction", { p_session_id: event.sessions.race, p_picks: t.RACE_PICKS }, alice.token)).status).toBeLessThan(300);
  reserve = freshReserve();
});

test.afterAll(async function () {
  w.retireTestEvent(event);
  await api.dispose();
});

// ---------------------------------------------------------------- helpers
function freshReserve() { // a made-up reserve driver whose code is not in the database yet
  for (let i = 0; i < 30; i++) {
    const r = w.newReserve();
    if (db.psql("select count(*) from public.drivers where id = " + db.literal(r.id)) === "0") { return r; }
  }
  throw new Error("could not find an unused reserve code");
}

const esc = function (s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); };
const button = function (scope, name) { return scope.getByRole("button", { name: name, exact: true }); };
const changesMsg = function (page) { return page.locator("#changes-message"); };
const penaltiesMsg = function (page) { return page.locator("#penalties-message"); };
const eventCards = function (page, listId) { return page.locator(listId + " .dc-card").filter({ hasText: event.name }); };

async function openTab(page, context, tab) {
  await p.loginAs(context, admin);
  await page.goto("/admin.html");
  await expect(page.locator("#admin-panel")).toBeVisible();
  await page.locator("#at-tab-" + tab).click();
  await expect(page.locator("#at-pane-" + tab)).toBeVisible();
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

function countWhere(table, where) { return Number(db.psql("select count(*) from public." + table + " where " + where)); }
function notices(kindLike) {
  return countWhere("player_notifications", "user_id = " + db.literal(alice.id) + "::uuid and kind like " + db.literal(kindLike));
}

// Driver changes: choose the weekend and the outgoing driver (Stroll), and fill in a new reserve driver.
async function chooseWeekendAndDriver(page) {
  await expect(page.locator('#dc-event option[value="' + event.id + '"]')).toHaveCount(1);
  await page.locator("#dc-event").selectOption(event.id);
  await expect(page.locator('#dc-out option[value="2026-str"]')).toHaveCount(1);
  await page.locator("#dc-out").selectOption("2026-str");
}
async function fillNewDriver(page, r) {
  await page.locator("#dc-code").fill(r.code.toLowerCase()); // the form turns it into capitals
  await page.locator("#dc-name").fill(r.spec.full_name);
  await page.locator("#dc-number").fill(r.spec.car_number);
  await page.locator("#dc-api").fill(r.spec.external_id);
}

// ---------------------------------------------------------------- Driver changes
test.describe("driver changes", function () {
  test("the form asks for a weekend, an outgoing driver and a complete replacement, and says what is missing", async function ({ page, context }) {
    await openTab(page, context, "changes");
    const review = button(page, "Review affected sessions");
    await review.click();
    await expect(changesMsg(page)).toHaveText("Choose a Grand Prix.");
    await expect(page.locator("#dc-out")).toHaveText(/Choose a Grand Prix first/);

    await expect(page.locator('#dc-event option[value="' + event.id + '"]')).toHaveCount(1);
    await page.locator("#dc-event").selectOption(event.id);
    await review.click();
    await expect(changesMsg(page)).toHaveText("Choose the outgoing driver.");
    await expect(page.locator('#dc-out option[value="2026-str"]')).toHaveCount(1);
    await page.locator("#dc-out").selectOption("2026-str");
    await expect(page.locator("#dc-team")).toHaveValue("Aston Martin"); // the team is filled in from the outgoing driver

    await page.locator("#dc-code").fill("ab");
    await review.click();
    await expect(changesMsg(page)).toHaveText("The driver code must be three letters.");
    await page.locator("#dc-code").fill("abc");
    await review.click();
    await expect(changesMsg(page)).toHaveText("Enter the new driver's name.");
    await page.locator("#dc-name").fill("Test Driver");
    await page.locator("#dc-team").fill("");
    await review.click();
    await expect(changesMsg(page)).toHaveText("Enter the new driver's team.");
    await page.locator("#dc-team").fill("Aston Martin");
    await review.click();
    await expect(changesMsg(page)).toHaveText("Enter the results-API driver id.");
    await page.locator("#dc-api").fill("test_driver");
    await page.locator("#dc-number").fill("123");
    await review.click();
    await expect(changesMsg(page)).toHaveText("The car number must be between 1 and 99.");

    // a replacement who is already in the list
    await page.getByLabel("Driver already in the list").check();
    await expect(page.locator("#dc-in-existing")).toBeVisible();
    await expect(page.locator("#dc-code")).toBeHidden();
    await expect(page.locator('#dc-in-existing option[value="2026-str"]')).toHaveCount(0); // not the outgoing driver himself
    await expect(page.locator('#dc-in-existing option[value="2026-ver"]')).toHaveCount(1);
    await review.click();
    await expect(changesMsg(page)).toHaveText("Choose the replacement driver.");
    await page.getByLabel("New driver", { exact: true }).check();
    await expect(page.locator("#dc-code")).toBeVisible();
  });

  test("reviewing lists each session with its time, state and saved predictions; past sessions cannot be chosen", async function ({ page, context }) {
    await openTab(page, context, "changes");
    await chooseWeekendAndDriver(page);
    await fillNewDriver(page, reserve);
    await button(page, "Review affected sessions").click();

    await expect(page.locator(".dc-preview h3")).toHaveText("4. Review");
    await expect(page.locator(".dc-summary")).toHaveText(
      new RegExp("^" + esc(event.name) + ": STR - .+\\s+→\\s+" + reserve.code + " - " + esc(reserve.spec.full_name) + " \\(new driver\\)$"));
    const row = function (name) {
      return page.locator(".dc-session").filter({ has: page.locator("strong", { hasText: new RegExp("^" + name + "$") }) });
    };
    await expect(page.locator(".dc-session")).toHaveCount(3);
    await expect(row("Sprint").locator("input")).toBeDisabled();
    await expect(row("Sprint").locator("input")).not.toBeChecked();
    await expect(row("Sprint")).toContainText("Already taken place");
    await expect(row("Sprint")).toContainText("0 saved predictions");
    for (const name of ["Qualifying", "Race"]) {
      await expect(row(name).locator("input")).toBeEnabled();
      await expect(row(name).locator("input")).toBeChecked();
      await expect(row(name)).toContainText("Upcoming");
      await expect(row(name)).toContainText("1 saved prediction");
    }
    await expect(page.locator(".dc-preview .step-hint").first()).toContainText("Their saved predictions are never changed.");

    const confirm = button(page, "Confirm substitution");
    await expect(confirm).toBeEnabled();
    await row("Qualifying").locator("input").uncheck();
    await row("Race").locator("input").uncheck();
    await expect(confirm).toBeDisabled(); // nothing selected
    await row("Race").locator("input").check();
    await expect(confirm).toBeEnabled();

    await page.locator("#dc-name").fill(reserve.spec.full_name + "!"); // changing the choice discards the review
    await expect(page.locator(".dc-preview h3")).toHaveCount(0);
  });

  test("registering a new reserve driver asks first, tells how many players were notified, and shows in the history", async function ({ page, context }) {
    await openTab(page, context, "changes");
    await chooseWeekendAndDriver(page);
    await fillNewDriver(page, reserve);
    await button(page, "Review affected sessions").click();
    await expect(page.locator(".dc-session")).toHaveCount(3);
    await page.locator("#dc-note").fill("UI test");

    const confirm = button(page, "Confirm substitution");
    const asked = await clickConfirm(page, confirm, false);
    expect(asked).toMatch(new RegExp("^Register this substitution\\?\\n\\n" + esc(event.name) + "\\nSTR out, " + reserve.code + " - " +
      esc(reserve.spec.full_name) + " \\(new driver\\) in\\nSessions: (Qualifying, Race|Race, Qualifying)\\n\\n" +
      "Players with a saved prediction for these sessions will be notified\\.$"));
    expect(countWhere("driver_substitutions", "event_id = " + db.literal(event.id))).toBe(0); // cancelled: nothing happened

    await clickConfirm(page, confirm, true);
    await expect(changesMsg(page)).toHaveText("Substitution registered. 1 player was notified.");
    await expect(changesMsg(page)).toHaveClass(/\bok\b/);
    await expect(page.locator("#dc-event")).toHaveValue(""); // the form starts again

    const card = eventCards(page, "#changes-list");
    await expect(card).toHaveCount(1);
    await expect(card.locator(".dc-card-head")).toContainText(event.name + ": STR → " + reserve.code);
    await expect(card.locator(".dc-meta").first()).toContainText("→ " + reserve.spec.full_name + " (Aston Martin)");
    await expect(card.locator(".dc-meta").nth(1)).toContainText("by " + admin.displayName + " · UI test");
    await expect(card.locator(".dc-chip")).toHaveText(["Qualifying: applied", "Race: applied"]);
    await expect(card.locator("details summary")).toHaveText("History (2)");
    await expect(button(card, "Revert")).toBeVisible();

    expect(countWhere("driver_substitutions", "event_id = " + db.literal(event.id))).toBe(1);
    expect(db.psql("select is_active::text || '|' || external_id from public.drivers where id = " + db.literal(reserve.id)))
      .toBe("false|" + reserve.spec.external_id); // a reserve is not on the standard grid
    expect(notices("substitution")).toBe(1);
  });

  test("a substitution is reverted with a reason, after a confirmation, and the history keeps both steps", async function ({ page, context }) {
    await openTab(page, context, "changes");
    const card = eventCards(page, "#changes-list");
    await expect(card).toHaveCount(1);
    await button(card, "Revert").click();
    await expect(card.locator(".dc-revert-box .step-hint")).toContainText("Saved predictions are never changed.");

    await button(card, "Confirm revert").click();
    await expect(changesMsg(page)).toHaveText("A reason of at least three characters is required.");
    await card.getByLabel("Reason", { exact: true }).fill("Driver is fit again");
    const asked = await clickConfirm(page, button(card, "Confirm revert"), false);
    expect(asked).toBe("Revert this substitution (" + event.name + ")?\n\nPlayers with a saved prediction for the affected sessions will be notified.");
    await expect(card.locator(".dc-chip")).toHaveText(["Qualifying: applied", "Race: applied"]); // cancelled: unchanged

    await clickConfirm(page, button(card, "Confirm revert"), true);
    await expect(changesMsg(page)).toHaveText("Reverted 2 session(s). 1 player was notified.");
    await expect(changesMsg(page)).toHaveClass(/\bok\b/);
    const after = eventCards(page, "#changes-list");
    await expect(after.locator(".dc-chip")).toHaveText(["Qualifying: reverted", "Race: reverted"]);
    await expect(after.locator("details summary")).toHaveText("History (4)"); // two applied, two reverted
    await expect(button(after, "Revert")).toHaveCount(0);
    expect(notices("substitution_reverted")).toBe(1);
  });
});

// ---------------------------------------------------------------- Grid penalties
async function chooseRaceAndVer(page) {
  await expect(page.locator('#pn-event option[value="' + event.id + '"]')).toHaveCount(1);
  await page.locator("#pn-event").selectOption(event.id);
  await expect(page.locator('#pn-session option[value="' + event.sessions.race + '"]')).toHaveCount(1);
  await page.locator("#pn-session").selectOption(event.sessions.race);
  await expect(page.locator('#pn-driver option[value="2026-ver"]')).toHaveCount(1);
  await page.locator("#pn-driver").selectOption("2026-ver");
}

test.describe("grid penalties", function () {
  test("the choices follow each other: Sprint or Race, then that session's lineup, and places only for place penalties", async function ({ page, context }) {
    await openTab(page, context, "penalties");
    await expect(page.locator("#pn-session")).toHaveText(/Choose a Grand Prix first/);
    await expect(page.locator("#pn-driver")).toHaveText(/Choose a session first/);
    await expect(page.locator("#pn-event option")).not.toHaveCount(0);
    await page.locator("#pn-event").selectOption(event.id);
    await expect(page.locator("#pn-session option")).toHaveText([/^Choose a session$/, /^Sprint \(/, /^Race \(/]); // only Sprint and Race get grid penalties
    await page.locator("#pn-session").selectOption(event.sessions.race);
    await expect(page.locator('#pn-driver option[value="2026-ver"]')).toHaveText(/^VER - .+ \(.+\)$/);
    await expect(page.locator('#pn-driver option[value="' + reserve.id + '"]')).toHaveCount(0); // the reverted reserve is not in the lineup

    await expect(page.locator("#pn-type option")).toHaveText(["Grid places", "Start from the back of the grid", "Pit-lane start"]);
    await expect(page.locator("#pn-places")).toBeVisible();
    await page.locator("#pn-type").selectOption("pit_lane");
    await expect(page.locator("#pn-places")).toBeHidden();
    await page.locator("#pn-type").selectOption("back_of_grid");
    await expect(page.locator("#pn-places")).toBeHidden();
    await page.locator("#pn-type").selectOption("places");
    await expect(page.locator("#pn-places")).toBeVisible();
  });

  test("an incomplete penalty is refused with a message that says what is wrong", async function ({ page, context }) {
    await openTab(page, context, "penalties");
    const review = button(page, "Review penalty");
    await review.click();
    await expect(penaltiesMsg(page)).toHaveText("Choose the Grand Prix, the session and the driver.");
    await chooseRaceAndVer(page);
    await review.click();
    await expect(penaltiesMsg(page)).toHaveText("Enter the number of grid places (1 to 22).");
    await page.locator("#pn-places").fill("23");
    await review.click();
    await expect(penaltiesMsg(page)).toHaveText("Enter the number of grid places (1 to 22).");
    await page.locator("#pn-places").fill("5");
    await page.locator("#pn-original").fill("abc");
    await review.click();
    await expect(penaltiesMsg(page)).toHaveText("The original start position must be a number from 1 to 30.");
    await page.locator("#pn-original").fill("0");
    await review.click();
    await expect(penaltiesMsg(page)).toHaveText("The original start position must be a number from 1 to 30.");
    await page.locator("#pn-original").fill("");
    await page.locator("#pn-adjusted").fill("x");
    await review.click();
    await expect(penaltiesMsg(page)).toHaveText("The adjusted start position must be a number from 1 to 30.");
    await page.locator("#pn-adjusted").fill("");
    await page.locator("#pn-reason").fill("ab");
    await review.click();
    await expect(penaltiesMsg(page)).toHaveText("Enter the reason or the official information.");
  });

  test("a penalty for a session that has already taken place is reviewed but cannot be confirmed", async function ({ page, context }) {
    await openTab(page, context, "penalties");
    await expect(page.locator('#pn-event option[value="' + event.id + '"]')).toHaveCount(1);
    await page.locator("#pn-event").selectOption(event.id);
    await expect(page.locator('#pn-session option[value="' + event.sessions.sprint + '"]')).toHaveCount(1);
    await page.locator("#pn-session").selectOption(event.sessions.sprint);
    await expect(page.locator('#pn-driver option[value="2026-ver"]')).toHaveCount(1);
    await page.locator("#pn-driver").selectOption("2026-ver");
    await page.locator("#pn-places").fill("5");
    await page.locator("#pn-reason").fill("Unsafe release");
    await button(page, "Review penalty").click();
    await expect(page.locator(".dc-preview h3")).toHaveText("6. Review");
    await expect(page.locator(".dc-preview .editor-message.error")).toBeVisible();
    await expect(button(page, "Confirm penalty")).toHaveCount(0);
  });

  test("registering a penalty asks first, notifies the player who saved a prediction, and shows it in force", async function ({ page, context }) {
    await openTab(page, context, "penalties");
    await chooseRaceAndVer(page);
    await page.locator("#pn-places").fill("5");
    await page.locator("#pn-original").fill("2");
    await page.locator("#pn-adjusted").fill("7");
    await page.locator("#pn-reason").fill("Unsafe release");
    await page.locator("#pn-reference").fill("Doc 12");
    await button(page, "Review penalty").click();

    await expect(page.locator(".dc-preview h3")).toHaveText("6. Review");
    await expect(page.locator(".dc-summary")).toHaveText(
      new RegExp("^" + esc(event.name) + " - Race: VER - .+, 5-place grid penalty \\(from P2 to P7\\)$"));
    await expect(page.locator(".dc-preview .dc-meta")).toContainText("1 saved prediction");
    const review = page.locator(".dc-preview").filter({ has: page.locator("h3", { hasText: "6. Review" }) });
    await expect(review).toContainText("A grid penalty changes the starting position only.");

    const confirm = button(page, "Confirm penalty");
    await expect(confirm).toBeEnabled();
    const asked = await clickConfirm(page, confirm, false);
    expect(asked).toBe("Register this grid penalty?\n\n" + event.name + " - Race\nVER: 5-place grid penalty (from P2 to P7)\n\n" +
      "Players with a saved prediction for this session will be notified. Predictions and scoring are not affected.");
    expect(countWhere("grid_penalties", "session_id = " + db.literal(event.sessions.race) + " and entry_type = 'penalty'")).toBe(0);

    await clickConfirm(page, confirm, true);
    await expect(penaltiesMsg(page)).toHaveText("Grid penalty registered. 1 player was notified.");
    await expect(penaltiesMsg(page)).toHaveClass(/\bok\b/);
    await expect(page.locator("#pn-event")).toHaveValue("");

    const card = eventCards(page, "#penalties-list");
    await expect(card).toHaveCount(1);
    await expect(card.locator("strong")).toHaveText(event.name + " - Race: VER, 5-place grid penalty (from P2 to P7)");
    await expect(card.locator(".dc-meta").first()).toContainText("· Unsafe release · Doc 12");
    await expect(card.locator(".dc-chip")).toHaveText("In force");
    await expect(button(card, "Revoke or correct")).toBeVisible();
    expect(countWhere("grid_penalties", "session_id = " + db.literal(event.sessions.race) + " and entry_type = 'penalty'")).toBe(1);
    expect(notices("grid_penalty")).toBe(1);
  });

  test("a penalty can be corrected (the old one revoked, the new one registered) and then revoked, and nothing is deleted", async function ({ page, context }) {
    await openTab(page, context, "penalties");
    const original = eventCards(page, "#penalties-list").filter({ hasText: "5-place grid penalty" });
    await expect(original).toHaveCount(1);
    await button(original, "Revoke or correct").click();
    await expect(original.locator(".dc-revert-box .step-hint")).toContainText("Nothing is deleted.");

    await button(original, "Confirm").click();
    await expect(penaltiesMsg(page)).toHaveText("A reason of at least three characters is required.");
    await original.getByLabel("Reason for the change", { exact: true }).fill("Stewards correction");
    await original.getByLabel("Replace it with a corrected penalty").check();
    await expect(original.getByLabel("Number of grid places")).toHaveValue("5"); // pre-filled with what it is now
    await expect(original.getByLabel("Original start position")).toHaveValue("2");
    await expect(original.getByLabel("Adjusted start position")).toHaveValue("7");
    await original.getByLabel("Reason or official information for the corrected penalty").fill("ab");
    await button(original, "Confirm").click();
    await expect(penaltiesMsg(page)).toHaveText("Enter the reason or the official information.");

    await original.getByLabel("Number of grid places").fill("10");
    await original.getByLabel("Adjusted start position").fill("12");
    await original.getByLabel("Reason or official information for the corrected penalty").fill("Second offence");
    const asked = await clickConfirm(page, button(original, "Confirm"), false);
    expect(asked).toBe("Revoke and replace this penalty?\n\n" + event.name + "\n\nPlayers with a saved prediction for this session will be notified.");
    await clickConfirm(page, button(original, "Confirm"), true);
    await expect(penaltiesMsg(page)).toHaveText("Penalty corrected. 1 player was notified.");

    const cards = eventCards(page, "#penalties-list");
    await expect(cards).toHaveCount(2);
    const fixed = cards.first(); // newest first
    await expect(fixed.locator("strong")).toHaveText(event.name + " - Race: VER, 10-place grid penalty (from P2 to P12)");
    await expect(fixed.locator(".dc-chip")).toHaveText("In force");
    const old = cards.nth(1);
    await expect(old.locator(".dc-chip")).toHaveText("Revoked");
    await expect(old.locator(".dc-log")).toContainText("by " + admin.displayName + " · Stewards correction");
    await expect(button(old, "Revoke or correct")).toHaveCount(0); // a revoked penalty cannot be changed again

    // now withdraw the corrected one without a replacement
    await button(fixed, "Revoke or correct").click();
    await fixed.getByLabel("Reason for the change", { exact: true }).fill("Overturned on appeal");
    const asked2 = await clickConfirm(page, button(fixed, "Confirm"), true);
    expect(asked2).toBe("Revoke this penalty?\n\n" + event.name + "\n\nPlayers with a saved prediction for this session will be notified.");
    await expect(penaltiesMsg(page)).toHaveText("Penalty revoked. 1 player was notified.");
    await expect(eventCards(page, "#penalties-list").locator(".dc-chip")).toHaveText(["Revoked", "Revoked"]);

    const race = db.literal(event.sessions.race);
    expect(countWhere("grid_penalties", "session_id = " + race + " and entry_type = 'penalty'")).toBe(2);
    expect(countWhere("grid_penalties", "session_id = " + race + " and entry_type = 'revocation'")).toBe(2);
    expect(notices("grid_penalty%")).toBeGreaterThanOrEqual(3); // registered, corrected, revoked
    expect(notices("grid_penalty_revoked")).toBeGreaterThanOrEqual(1);
  });
});