// Lights Out: the season picks card on the Predictions page (T11c, against the LOCAL Supabase stack).
// Every test builds its own throw-away season (tests/fixtures/test-season.js) with the Round 1 and Round 5 times it needs,
// makes its own group member, and uses the real page. What is saved is always read back from the database.
const { test, expect } = require("../fixtures/app");
const { Api } = require("../fixtures/api");
const p = require("../fixtures/predict"); // loginAs
const ts = require("../fixtures/test-season");
const seasonLock = require("../fixtures/season-lock");

test.describe.configure({ mode: "serial" }); // only one season may be open at a time: the card shows a single season

let api;
let season = null;

test.beforeAll(async function () {
  test.setTimeout(240000); // may have to wait for the API season tests: only one file at a time may use seasons
  await seasonLock.acquireSeasonLock("season-picks-e2e");
  ts.deleteLeftovers();
  api = await Api.create();
});
test.afterEach(function () {
  if (season) { ts.deleteTestSeason(season); season = null; }
});
test.afterAll(async function () {
  ts.deleteLeftovers();
  seasonLock.releaseSeasonLock("season-picks-e2e");
  await api.dispose();
});

async function member(context, label) {
  const user = await api.createMember(label);
  await p.loginAs(context, user);
  return user;
}

// The Season picks entry in the page's rail is the way to the card (other specs may have opened sessions at the same time).
// While a page has no open session it switches to Season picks by itself, and switches back when sessions appear (other test
// files keep sessions open). Clicking the entry ourselves always, even if it already looks selected, ends that automatic switch.
async function openSeason(page) {
  await page.goto("/predict.html");
  const entry = page.locator(".pl-season-item button.pl-sess");
  await expect(entry).toBeVisible();
  await entry.click();
  await expect(page.locator("#pl")).toHaveAttribute("data-view", "season");
  await expect(page.locator("#season-card")).toBeVisible();
}

const railChip = function (page) { return page.locator(".pl-season-item .pl-chip"); };
const driverChip = function (page, d) { return page.locator('#sp-body button.dchip[data-id="' + d.id + '"]'); };
const teamChip = function (page, name) { return page.locator('#sp-body button.dchip[data-team="' + name + '"]'); };
const saveButton = function (page) { return page.getByRole("button", { name: "Save season picks" }); };

test.describe("what the card shows", function () {
  test("while the Round 1 times are not confirmed it says the picks open later", async function ({ page, context }) {
    season = ts.createTestSeason("wait", { lock: "null" });
    await member(context, "wait");
    await openSeason(page);
    await expect(page.locator("#sp-sub")).toHaveText(season.season + " champions");
    await expect(page.locator("#sp-state")).toHaveAttribute("data-kind", "waiting");
    await expect(page.locator("#sp-state")).toHaveText(
      "Season picks open once the " + season.season + " drivers and the Round 1 session times are confirmed.");
    await expect(railChip(page)).toHaveText("Opens soon");
    await expect(page.locator("#sp-body button.dchip")).toHaveCount(0);
  });

  test("a player who has nothing to pick and no way to pick sees no card at all", async function ({ page, context }) {
    // Round 1 has started, the late window is open, but this player joined BEFORE the lock and never picked.
    season = ts.createTestSeason("none", { lock: "now() - interval '1 hour'", late: "now() + interval '3 days'" });
    const user = await member(context, "none");
    ts.joinedLongAgo(user);
    const windows = page.waitForResponse(function (r) { return r.url().indexOf("/rest/v1/season_prediction_windows") !== -1; });
    const members = page.waitForResponse(function (r) { return r.url().indexOf("/rest/v1/group_members") !== -1; });
    await page.goto("/predict.html");
    await Promise.all([windows, members]);
    await page.evaluate(function () { return new Promise(function (resolve) { setTimeout(resolve, 500); }); }); // let the page act on them
    await expect(page.locator("#season-card")).toBeHidden();
    await expect(page.locator(".pl-season-item")).toHaveCount(0);
  });
});

test.describe("picking", function () {
  test("before the lock: pick a driver and a team, save, change, save again", async function ({ page, context }) {
    season = ts.createTestSeason("open", { lock: "now() + interval '2 days'" });
    const user = await member(context, "open");
    const [a, , , d] = season.drivers;
    await openSeason(page);

    await expect(page.locator("#sp-sub")).toHaveText(season.season + " champions");
    await expect(page.locator("#sp-state")).toHaveAttribute("data-kind", "open");
    await expect(page.locator("#sp-state")).toHaveText(/^Locks .+ \(your local time\)\. You can change your picks until then\.$/);
    await expect(railChip(page)).toHaveText("To do");
    await expect(page.locator("#sp-body button.dchip[data-id]")).toHaveCount(4);
    await expect(page.locator("#sp-body button.dchip[data-team]")).toHaveCount(2);

    const status = page.locator("#sp-body .pick-status");
    await expect(status).toHaveText("Pick a driver and a team");
    await expect(saveButton(page)).toBeDisabled();
    await driverChip(page, a).click();
    await expect(status).toHaveText("Pick a team");
    await expect(saveButton(page)).toBeDisabled();
    await teamChip(page, "Alpha Racing").click();
    await expect(status).toHaveText("Ready to save");
    await expect(driverChip(page, a)).toHaveAttribute("aria-pressed", "true");
    await expect(saveButton(page)).toBeEnabled();

    await saveButton(page).click();
    const message = page.locator("#sp-body .message");
    await expect(message).toHaveText("Season picks saved. You can change them until the lock time.");
    await expect(message).toHaveClass(/\bok\b/);
    await expect(status).toHaveText("Saved");
    await expect(saveButton(page)).toBeDisabled();
    await expect(railChip(page)).toHaveText("Saved");
    expect(ts.savedPick(user, season)).toBe(a.id + "|Alpha Racing|false");

    await driverChip(page, d).click();
    await teamChip(page, "Bravo Racing").click();
    await expect(status).toHaveText("Ready to save");
    await saveButton(page).click();
    await expect(status).toHaveText("Saved");
    expect(ts.savedPick(user, season)).toBe(d.id + "|Bravo Racing|false");
  });

  test("after the lock, a player who joined later can still pick, for half points", async function ({ page, context }) {
    season = ts.createTestSeason("late", { lock: "now() - interval '1 day'", late: "now() + interval '3 days'" });
    const user = await member(context, "late");
    const [a] = season.drivers;
    await openSeason(page);

    await expect(page.locator("#sp-state")).toHaveAttribute("data-kind", "open");
    await expect(page.locator("#sp-state")).toHaveText(/^Late entry open until .+ \(your local time\)\. Your points count for half\.$/);
    await expect(page.locator("#sp-body .points-note")).toContainText("Picks made after the main lock count for half.");
    await driverChip(page, a).click();
    await teamChip(page, "Alpha Racing").click();
    await saveButton(page).click();
    await expect(page.locator("#sp-body .message")).toHaveText(
      "Season picks saved. They count for half points. You can change them until the late deadline.");
    expect(ts.savedPick(user, season)).toBe(a.id + "|Alpha Racing|true");
  });

  test("if the lock passes while the page is open, the save is refused and the card says so", async function ({ page, context }) {
    season = ts.createTestSeason("race", { lock: "now() + interval '2 days'" });
    const user = await member(context, "race");
    const [a] = season.drivers;
    await openSeason(page);
    await driverChip(page, a).click();
    await teamChip(page, "Alpha Racing").click();
    await expect(page.locator("#sp-body .pick-status")).toHaveText("Ready to save");

    ts.moveLock(season, "now() - interval '1 hour'"); // the deadline passes behind the page's back
    await saveButton(page).click();
    await expect(page.locator("#sp-state")).toHaveText("Season predictions are closed");
    await expect(page.locator("#sp-state")).toHaveAttribute("data-kind", "closed");
    await expect(page.locator("#sp-body")).toHaveText("");
    expect(ts.savedPick(user, season)).toBeNull();
  });
});

test.describe("after the picks have closed", function () {
  test("a player who picked on time sees their picks, locked, and no way to change them", async function ({ page, context }) {
    season = ts.createTestSeason("locked", { lock: "now() - interval '1 hour'", late: "now() + interval '3 days'" });
    const user = await member(context, "locked");
    ts.joinedLongAgo(user);
    ts.insertPick(user, season, "AAA", "Alpha Racing", false);
    await openSeason(page);

    await expect(page.locator("#sp-state")).toHaveAttribute("data-kind", "closed");
    await expect(page.locator("#sp-state")).toHaveText(/^Season picks locked .+\.$/);
    await expect(page.locator("#sp-state")).not.toContainText("half");
    await expect(railChip(page)).toHaveText("Locked");
    const chips = page.locator("#sp-body div.dchip");
    await expect(chips).toHaveCount(2);
    await expect(chips.nth(0).locator(".dc-code")).toHaveText("AAA");
    await expect(chips.nth(1).locator(".dc-code")).toHaveText("Alpha Racing");
    await expect(saveButton(page)).toHaveCount(0);
  });

  test("a half-value pick is shown as locked with the half-points note once the late deadline has passed", async function ({ page, context }) {
    season = ts.createTestSeason("half", { lock: "now() - interval '2 days'", late: "now() - interval '1 day'" });
    const user = await member(context, "half");
    ts.insertPick(user, season, "BBB", "Alpha Racing", true);
    await openSeason(page);

    await expect(page.locator("#sp-state")).toHaveAttribute("data-kind", "closed");
    await expect(page.locator("#sp-state")).toHaveText(
      /^Season picks locked .+\. Picked after the main lock, so these count for half points\.$/);
    await expect(page.locator("#sp-body div.dchip").nth(0).locator(".dc-code")).toHaveText("BBB");
    await expect(saveButton(page)).toHaveCount(0);
  });
});