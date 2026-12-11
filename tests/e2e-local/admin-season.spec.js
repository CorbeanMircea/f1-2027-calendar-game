// Lights Out: the Admin "Season results" tab (T12d3, LOCAL stack), through the real forms: the season card, the final standings
// editor, pending / reject / approve, a correction after approval, and the override of a player's season picks with a logged reason.
// It uses throw-away seasons (tests/fixtures/test-season.js) and the shared season lock, so it never touches the seeded seasons
// and never overlaps the other specs that open or close season windows.
const { test, expect } = require("../fixtures/app");
const { Api } = require("../fixtures/api");
const db = require("../fixtures/local-db");
const p = require("../fixtures/predict");
const ts = require("../fixtures/test-season");
const seasonLock = require("../fixtures/season-lock");

test.describe.configure({ mode: "serial" });

const OWNER = "admin-season-e2e";
const OPEN = "now() + interval '2 days'";
const LATE_OPEN = "now() + interval '5 days'";
const PAST = "now() - interval '1 day'";
const TEAMS = ["Alpha Racing", "Bravo Racing", "Charlie Racing"];

let api;
let admin;
let alice;
let bob;
let season;
let A; // the season's drivers: AAA, BBB, CCC, DDD, EEE, FFF
let C;
let D;
let E;

test.beforeAll(async function () {
  test.setTimeout(240000); // may have to wait for the other season specs: only one file at a time may use seasons
  await seasonLock.acquireSeasonLock(OWNER);
  ts.deleteLeftovers();
  api = await Api.create();
  season = ts.createTestSeason("adms", { lock: OPEN, late: LATE_OPEN }, { teams: 3 });
  A = season.drivers[0]; C = season.drivers[2]; D = season.drivers[3]; E = season.drivers[4];
  admin = await api.createMember("ads-admin");
  api.makeAdmin(admin.id);
  alice = await api.createMember("ads-alice");
  bob = await api.createMember("ads-bob");
  const saved = await api.rpc("submit_season_prediction", { p_season: season.season, p_driver: A.id, p_team: "Alpha Racing" }, alice.token);
  expect(saved.status, JSON.stringify(saved.body)).toBeLessThan(300);
});

test.afterAll(async function () {
  if (season) { ts.deleteTestSeason(season); }
  ts.deleteLeftovers();
  seasonLock.releaseSeasonLock(OWNER);
  await api.dispose();
});

// ---------------------------------------------------------------- helpers
const button = function (scope, name) { return scope.getByRole("button", { name: name, exact: true }); };
const message = function (page) { return page.locator("#season-message"); };
const cardFor = function (page, s) {
  return page.locator("#season-list section.admin-card").filter({
    has: page.getByRole("heading", { level: 3, name: s.season + " season", exact: true }),
  });
};
const sub = function (scope, text) { return scope.locator("details").filter({ has: scope.page().locator("summary", { hasText: text }) }); };

async function openSeasonTab(page, context, s) {
  await p.loginAs(context, admin);
  await page.goto("/admin.html");
  await expect(page.locator("#admin-panel")).toBeVisible();
  await page.locator("#at-tab-season").click();
  await expect(page.locator("#at-pane-season")).toBeVisible();
  await expect(cardFor(page, s)).toBeVisible();
  return cardFor(page, s);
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

// Fills the final standings editor. Chosen drivers are disabled in the other two selects, so a swap needs a free driver in between.
async function chooseStandings(ed, drivers, teams) {
  for (const [i, place] of ["Champion", "2nd", "3rd"].entries()) {
    await ed.getByLabel("Drivers' " + place, { exact: true }).selectOption(drivers[i]);
    await ed.getByLabel("Constructors' " + place, { exact: true }).selectOption(teams[i]);
  }
}

const statuses = function () { return ts.resultStatuses(season); };
function seasonScore(user) {
  return Number(db.psql("select points from public.season_scores where season = " + season.season + " and user_id = " + db.literal(user.id) + "::uuid"));
}

// ---------------------------------------------------------------- tests
test.describe("the season card", function () {
  test("it shows who has picked and who has not, and that approval is blocked while the picks are open", async function ({ page, context }) {
    const c = await openSeasonTab(page, context, season);
    await expect(c.locator(".badges .badge")).toHaveText([/^1 of \d+ players have picks$/, "Picks still open: approval is blocked"]);
    await expect(c.locator(".step-hint").first()).toContainText("Main lock ");
    await expect(c.locator(".step-hint").first()).toContainText("late entry until ");
    await expect(button(c, "Enter the final standings")).toBeVisible();

    const picks = sub(c, "Players' picks (1)");
    await expect(picks.locator("tr")).toHaveCount(1);
    await expect(picks.locator("tr")).toContainText(alice.displayName);
    await expect(picks.locator("tr")).toContainText("AAA · Alpha Racing");
    await expect(picks.locator(".step-hint")).toContainText("No picks: ");
    await expect(picks.locator(".step-hint")).toContainText(bob.displayName);
    await expect(c.locator("summary", { hasText: "Pick changes by admins (0)" })).toBeVisible();
  });
});

test.describe("the final standings", function () {
  test("the editor refuses an incomplete form, never offers a driver or team twice, and saves a pending version with a points preview", async function ({ page, context }) {
    const c = await openSeasonTab(page, context, season);
    await button(c, "Enter the final standings").click();
    const ed = c.locator(".editor").filter({ hasText: "Final standings for" });
    await expect(ed.locator("h4")).toHaveText("Final standings for " + season.season + " (saved as a new pending version)");

    await button(ed, "Save as new pending version").click();
    await expect(ed.locator(".editor-message")).toHaveText("Choose all three drivers and all three teams.");
    await expect(ed.getByLabel("Drivers' Champion", { exact: true }).locator('option[value="' + A.id + '"]')).toHaveText("AAA - Test AAA (Alpha Racing)");
    await expect(ed.getByLabel("Constructors' Champion", { exact: true }).locator("option")).toHaveText(["Choose a team"].concat(TEAMS));

    await ed.getByLabel("Drivers' Champion", { exact: true }).selectOption(A.id);
    await ed.getByLabel("Constructors' Champion", { exact: true }).selectOption(TEAMS[0]);
    await expect(ed.getByLabel("Drivers' 2nd", { exact: true }).locator('option[value="' + A.id + '"]')).toBeDisabled();
    await expect(ed.getByLabel("Drivers' 3rd", { exact: true }).locator('option[value="' + A.id + '"]')).toBeDisabled();
    await expect(ed.getByLabel("Constructors' 2nd", { exact: true }).locator('option[value="' + TEAMS[0] + '"]')).toBeDisabled();
    await expect(ed.getByLabel("Drivers' Champion", { exact: true }).locator('option[value="' + A.id + '"]')).toBeEnabled(); // his own choice stays available

    await chooseStandings(ed, [A.id, C.id, E.id], TEAMS);
    await button(ed, "Save as new pending version").click();
    await expect(message(page)).toHaveText("Saved as a new pending version. Check the points preview below, then approve it.");
    await expect(message(page)).toHaveClass(/\bok\b/);

    await expect(c.locator("h4.ss-sub")).toHaveText(["Pending result (version 1)"]);
    const blocks = c.locator(".result-data .result-block");
    await expect(blocks.nth(0).locator("h4")).toHaveText("Drivers' championship");
    await expect(blocks.nth(0).locator("li")).toHaveText(["AAA - Test AAA", "CCC - Test CCC", "EEE - Test EEE"]);
    await expect(blocks.nth(1).locator("h4")).toHaveText("Constructors' championship");
    await expect(blocks.nth(1).locator("li")).toHaveText(TEAMS);
    await expect(sub(c, "Points preview if approved (1 player(s))")).toBeVisible();
    await expect(sub(c, "Points preview if approved").locator("tr")).toContainText("110 pts"); // champion driver + champion team + both bonus
    await expect(button(c, "Approve")).toBeDisabled(); // the picks are still open
    await expect(c.locator(".step-hint").filter({ hasText: "Approval opens once the main lock and the late entry window have passed." })).toBeVisible();
    expect(statuses()).toEqual(["1:pending"]);
  });

  test("editing replaces the pending version, Cancel closes the editor, and rejecting discards it", async function ({ page, context }) {
    const c = await openSeasonTab(page, context, season);
    await button(c, "Edit").click();
    let ed = c.locator(".editor").filter({ hasText: "Final standings for" });
    await expect(ed.getByLabel("Drivers' Champion", { exact: true })).toHaveValue(A.id); // it starts from the pending result
    await expect(ed.getByLabel("Drivers' 2nd", { exact: true })).toHaveValue(C.id);
    await expect(ed.getByLabel("Constructors' 3rd", { exact: true })).toHaveValue(TEAMS[2]);
    await button(ed, "Cancel").click();
    await expect(c.locator(".editor").filter({ hasText: "Final standings for" })).toHaveCount(0);

    await button(c, "Edit").click();
    ed = c.locator(".editor").filter({ hasText: "Final standings for" });
    await ed.getByLabel("Drivers' 2nd", { exact: true }).selectOption(D.id);
    await button(ed, "Save as new pending version").click();
    await expect(message(page)).toHaveText("Saved as a new pending version. Check the points preview below, then approve it.");
    await expect(c.locator("h4.ss-sub")).toHaveText(["Pending result (version 2)"]);
    await expect(c.locator(".result-data .result-block").nth(0).locator("li").nth(1)).toHaveText("DDD - Test DDD");
    expect(statuses()).toEqual(["1:superseded", "2:pending"]);

    const asked = await clickConfirm(page, button(c, "Reject"), false);
    expect(asked).toBe("Reject this pending " + season.season + " season result?\nIt will be discarded and will not count.");
    expect(statuses()).toEqual(["1:superseded", "2:pending"]); // cancelled

    await clickConfirm(page, button(c, "Reject"), true);
    await expect(message(page)).toHaveText("Rejected.");
    await expect(c.locator("h4.ss-sub")).toHaveCount(0);
    await expect(button(c, "Enter the final standings")).toBeVisible();
    expect(statuses()).toEqual(["1:superseded", "2:rejected"]);

    await button(c, "Enter the final standings").click(); // enter it again, as it will be approved later
    ed = c.locator(".editor").filter({ hasText: "Final standings for" });
    await chooseStandings(ed, [A.id, C.id, E.id], TEAMS);
    await button(ed, "Save as new pending version").click();
    await expect(c.locator("h4.ss-sub")).toHaveText(["Pending result (version 3)"]);
    expect(statuses()).toEqual(["1:superseded", "2:rejected", "3:pending"]);
  });
});

test.describe("changing a player's season picks", function () {
  test("it needs a player, a driver, a team and a reason, asks first, and the picks table and the log show it", async function ({ page, context }) {
    let c = await openSeasonTab(page, context, season);
    const open = async function () {
      const d = sub(c, "Change a player's season picks");
      if (!(await d.evaluate(function (el) { return el.open; }))) { await d.locator("summary").click(); }
      return d;
    };
    let d = await open();
    await button(d, "Save change").click();
    await expect(d.locator(".editor-message")).toHaveText("Choose a player, a driver and a team.");

    await d.getByLabel("Player", { exact: true }).selectOption(alice.id); // choosing a player fills in his current picks
    await expect(d.getByLabel("Drivers' champion pick", { exact: true })).toHaveValue(A.id);
    await expect(d.getByLabel("Constructors' champion pick", { exact: true })).toHaveValue("Alpha Racing");

    await d.getByLabel("Player", { exact: true }).selectOption(bob.id); // Bob has no picks yet
    await expect(d.getByLabel("Drivers' champion pick", { exact: true })).toHaveValue("");
    await button(d, "Save change").click();
    await expect(d.locator(".editor-message")).toHaveText("Choose a player, a driver and a team.");
    await d.getByLabel("Drivers' champion pick", { exact: true }).selectOption(C.id);
    await d.getByLabel("Constructors' champion pick", { exact: true }).selectOption("Bravo Racing");
    await button(d, "Save change").click();
    await expect(d.locator(".editor-message")).toHaveText("Write a short reason (at least 3 characters).");
    await d.getByLabel("Reason (required)", { exact: true }).fill("Missed the deadline");

    const asked = await clickConfirm(page, button(d, "Save change"), false);
    expect(asked).toBe("Set " + bob.displayName + "'s " + season.season + " picks to CCC and Bravo Racing?\nThis is saved in the log with your reason.");
    expect(ts.savedPick(bob, season)).toBeNull(); // cancelled

    await clickConfirm(page, button(d, "Save change"), true);
    await expect(message(page)).toHaveText("Picks changed for " + bob.displayName + ".");
    await expect(message(page)).toHaveClass(/\bok\b/);
    expect(ts.savedPick(bob, season)).toBe(C.id + "|Bravo Racing|false");
    c = cardFor(page, season);
    await expect(c.locator(".badges .badge").first()).toHaveText(/^2 of \d+ players have picks$/);
    await expect(sub(c, "Players' picks (2)").locator("tr").filter({ hasText: bob.displayName })).toContainText("CCC · Bravo Racing");
    await expect(sub(c, "Players' picks (2)").locator(".step-hint")).not.toContainText(bob.displayName); // no longer missing
    await expect(sub(c, "Points preview if approved").locator("tr").filter({ hasText: bob.displayName })).toContainText("35 pts"); // CCC 2nd (20) + Bravo 2nd (15)

    d = await open(); // a second change: the log shows what it was and what it is now
    await d.getByLabel("Player", { exact: true }).selectOption(bob.id);
    await d.getByLabel("Drivers' champion pick", { exact: true }).selectOption(E.id);
    await d.getByLabel("Reason (required)", { exact: true }).fill("Changed after the group chat");
    await clickConfirm(page, button(d, "Save change"), true);
    await expect(message(page)).toHaveText("Picks changed for " + bob.displayName + ".");
    expect(ts.savedPick(bob, season)).toBe(E.id + "|Bravo Racing|false");

    c = cardFor(page, season);
    const log = sub(c, "Pick changes by admins (2)");
    await log.locator("summary").click();
    await expect(log.locator("li")).toHaveCount(2); // newest first
    await expect(log.locator("li").nth(0)).toHaveText(new RegExp(
      "^.+ · " + admin.displayName + " set " + bob.displayName + ": CCC, Bravo Racing → EEE, Bravo Racing · “Changed after the group chat”$"));
    await expect(log.locator("li").nth(1)).toHaveText(new RegExp(
      "^.+ · " + admin.displayName + " set " + bob.displayName + ": CCC, Bravo Racing · “Missed the deadline”$"));
  });
});

test.describe("approving", function () {
  test("once the picks have closed Approve opens; it asks first, then calculates every player's season points", async function ({ page, context }) {
    ts.moveLock(season, PAST); // the main lock and the late window have both passed
    ts.moveLate(season, PAST);
    const c = await openSeasonTab(page, context, season);
    await expect(c.locator(".badges .badge")).toHaveText([/^2 of \d+ players have picks$/, "Picks closed"]);
    await expect(button(c, "Approve")).toBeEnabled();
    await expect(c.locator(".step-hint").filter({ hasText: "Approval opens once" })).toHaveCount(0);
    await expect(sub(c, "Points preview if approved").locator("tr").filter({ hasText: alice.displayName })).toContainText("110 pts");
    await expect(sub(c, "Points preview if approved").locator("tr").filter({ hasText: bob.displayName })).toContainText("25 pts"); // EEE 3rd (10) + Bravo 2nd (15)

    const asked = await clickConfirm(page, button(c, "Approve"), false);
    expect(asked).toBe("Approve this " + season.season + " season result?\nSeason points will be calculated for every player's picks.");
    expect(statuses()).toEqual(["1:superseded", "2:rejected", "3:pending"]); // cancelled

    await clickConfirm(page, button(c, "Approve"), true);
    await expect(message(page)).toHaveText("Approved. Season points were calculated.");
    await expect(message(page)).toHaveClass(/\bok\b/);
    await expect(c.locator("h4.ss-sub")).toHaveText(["Approved result (version 3)"]);
    await expect(c.locator(".step-hint").filter({ hasText: /^Approved / })).toContainText("by " + admin.displayName);
    await expect(sub(c, "Players' picks (2)").locator("tr").filter({ hasText: alice.displayName })).toContainText("110 pts");
    await expect(sub(c, "Players' picks (2)").locator("tr").filter({ hasText: bob.displayName })).toContainText("25 pts");
    await expect(button(c, "Enter a correction")).toBeVisible();
    expect(statuses()).toEqual(["1:superseded", "2:rejected", "3:approved"]);
    expect(seasonScore(alice)).toBe(110);
    expect(seasonScore(bob)).toBe(25);
  });

  test("a correction waits as a new pending version while the approved one stays in force; a pick change after approval updates points at once", async function ({ page, context }) {
    const c = await openSeasonTab(page, context, season);
    await button(c, "Enter a correction").click();
    const ed = c.locator(".editor").filter({ hasText: "Final standings for" });
    await expect(ed.getByLabel("Drivers' Champion", { exact: true })).toHaveValue(A.id); // it starts from the approved result
    await ed.getByLabel("Drivers' Champion", { exact: true }).selectOption(D.id); // swap Champion and 2nd through a free driver
    await ed.getByLabel("Drivers' 2nd", { exact: true }).selectOption(A.id);
    await ed.getByLabel("Drivers' Champion", { exact: true }).selectOption(C.id);
    await button(ed, "Save as new pending version").click();
    await expect(message(page)).toHaveText("Saved as a new pending version. Check the points preview below, then approve it.");

    await expect(c.locator("h4.ss-sub")).toHaveText(["Approved result (version 3)", "Pending result (version 4)"]);
    await expect(c.locator(".badge.warn")).toHaveText("Replaces approved version 3");
    await expect(sub(c, "Points preview if approved").locator("tr").filter({ hasText: alice.displayName })).toContainText("60 pts"); // AAA now 2nd (20) + Alpha (40)
    expect(seasonScore(alice), "the approved version is still in force").toBe(110);
    expect(statuses()).toEqual(["1:superseded", "2:rejected", "3:approved", "4:pending"]);

    await clickConfirm(page, button(c, "Approve"), true);
    await expect(message(page)).toHaveText("Approved. Season points were calculated.");
    await expect(c.locator("h4.ss-sub")).toHaveText(["Approved result (version 4)"]);
    expect(statuses()).toEqual(["1:superseded", "2:rejected", "3:superseded", "4:approved"]);
    expect(seasonScore(alice)).toBe(60);
    expect(seasonScore(bob)).toBe(25);

    const d = sub(cardFor(page, season), "Change a player's season picks"); // the result is approved: points update straight away
    await d.locator("summary").click();
    await d.getByLabel("Player", { exact: true }).selectOption(bob.id);
    await d.getByLabel("Drivers' champion pick", { exact: true }).selectOption(C.id);
    await d.getByLabel("Reason (required)", { exact: true }).fill("Correction after approval");
    await clickConfirm(page, button(d, "Save change"), true);
    await expect(message(page)).toHaveText("Picks changed for " + bob.displayName + ".");
    await expect(sub(cardFor(page, season), "Players' picks (2)").locator("tr").filter({ hasText: bob.displayName })).toContainText("75 pts"); // CCC champion (60) + Bravo 2nd (15)
    expect(seasonScore(bob)).toBe(75);
    await expect(cardFor(page, season).locator("summary", { hasText: "Pick changes by admins (3)" })).toBeVisible();
  });
});

test.describe("a season that is not ready", function () {
  test("when the Round 1 time is not confirmed the card says so and Approve stays closed", async function ({ page, context }) {
    const waiting = ts.createTestSeason("adms-none", { lock: "null" }, { teams: 3 });
    try {
      const saved = await api.rpc("admin_save_season_result", {
        p_season: waiting.season,
        p_drivers: [waiting.drivers[0].id, waiting.drivers[2].id, waiting.drivers[4].id],
        p_teams: TEAMS,
      }, admin.token);
      expect(saved.status, JSON.stringify(saved.body)).toBeLessThan(300);

      const c = await openSeasonTab(page, context, waiting);
      await expect(c.locator(".badges .badge")).toHaveText([/^0 of \d+ players have picks$/, "Lock time not confirmed: approval is blocked"]);
      await expect(c.locator(".step-hint").filter({ hasText: /^Main lock / })).toHaveCount(0); // no lock time to show
      await expect(c.locator("h4.ss-sub")).toHaveText(["Pending result (version 1)"]);
      await expect(button(c, "Approve")).toBeDisabled();
      await expect(button(c, "Edit")).toBeEnabled();
      await expect(sub(c, "Points preview if approved (0 player(s))")).toContainText("Nobody has season picks.");
    } finally {
      ts.deleteTestSeason(waiting);
    }
  });
});