// Lights Out: the Admin "Weekend check" tab (T12d3, LOCAL stack).
//   1. The rules, case by case: the page exposes its pure function window.LO_WEEKEND_CHECK.evaluate(facts, now, manual); the facts
//      are made up here, so every branch (sessions, drivers, lineup, penalties, results, importer, jobs, players, season picks) is checked.
//   2. The tab against the real database for a private test weekend.
//   3. The tab with made-up facts: manual ticks, the number on the tab (kept out of the tab's text, spoken by screen readers),
//      the colours, "Check again" and the weekend list.
const { test, expect } = require("../fixtures/app");
const { Api } = require("../fixtures/api");
const p = require("../fixtures/predict");
const t = require("../fixtures/test-event");

test.describe.configure({ mode: "serial" });

let api;
let admin;
let event;

test.beforeAll(async function () {
  api = await Api.create();
  admin = await api.createMember("ck-admin");
  api.makeAdmin(admin.id);
  event = t.createTestEvent("ck", { qualifying: "now() + interval '2 days'", race: "now() + interval '3 days'" });
});
test.afterAll(async function () {
  t.deleteTestEvent(event);
  await api.dispose();
});

// ---------------------------------------------------------------- made-up facts (the shape admin_weekend_check returns)
const NOW = Date.parse("2027-03-12T09:00:00Z");
const iso = function (offsetMs) { return new Date(NOW + offsetMs).toISOString(); };
const MIN = 60000;
const HOUR = 3600000;

function jobs(over) {
  const list = [
    { name: "import-results-every-30-min", active: true, schedule: "*/30 * * * *", last_run: iso(-15 * MIN), last_status: "succeeded" },
    { name: "import-session-times-daily", active: true, schedule: "0 3 * * *", last_run: iso(-6 * HOUR), last_status: "succeeded" },
    { name: "send-push-reminders-every-15-min", active: true, schedule: "*/15 * * * *", last_run: iso(-10 * MIN), last_status: "succeeded" },
  ];
  return Object.assign(list, over || {});
}

function facts(over) {
  return Object.assign({
    generated_at: iso(0),
    event: { id: "stub-2027", name: "Stub Grand Prix", round: 1, season: 2027, has_sprint: false },
    sessions: [
      { type: "qualifying", start_utc: iso(30 * HOUR), lineup: 22 },
      { type: "race", start_utc: iso(54 * HOUR), lineup: 22 },
    ],
    drivers: { active: 22, missing_api_id: [] },
    substitutions: [],
    penalties: [],
    past_without_result: [],
    importer: { recent: [], errors_24h: 0, last_log_at: null },
    jobs: jobs(),
    players: { members: 4, predicted_this_weekend: 4, devices: 6, players_with_devices: 4 },
    season_picks: null,
  }, over || {});
}

function find(result, text) {
  for (const g of result.groups) {
    for (const r of g.rows) { if (r.title.indexOf(text) !== -1) { return Object.assign({ group: g.title }, r); } }
  }
  return null;
}
function row(result, label, status, title, detail) {
  const r = find(result, title);
  expect.soft(r, label + ": a row titled '" + title + "' exists").toBeTruthy();
  if (r) {
    expect.soft(r.status, label + ": '" + title + "' status").toBe(status);
    if (detail !== undefined) { expect.soft(r.detail, label + ": '" + title + "' detail").toContain(detail); }
  }
}
function noRow(result, label, title) { expect.soft(find(result, title), label + ": no row '" + title + "'").toBeNull(); }

async function openCheck(page, context) {
  await p.loginAs(context, admin);
  await page.goto("/admin.html");
  await expect(page.locator("#admin-panel")).toBeVisible();
}

// ---------------------------------------------------------------- 1. the rules
test.describe("the rules of the checklist", function () {
  test("every check gives the right status and wording for its facts", async function ({ page, context }) {
    await openCheck(page, context);
    const sprintSessions = [
      { type: "sprint_qualifying", start_utc: iso(150 * MIN), lineup: 22 }, { type: "sprint", start_utc: iso(26 * HOUR), lineup: 22 },
      { type: "qualifying", start_utc: iso(30 * HOUR), lineup: 22 }, { type: "race", start_utc: iso(54 * HOUR), lineup: 22 },
    ];
    const cases = {
      perfect: { facts: facts() },
      noSessions: { facts: facts({ sessions: [{ type: "race", start_utc: iso(54 * HOUR), lineup: 22 }] }) },
      noTime: { facts: facts({ sessions: [{ type: "qualifying", start_utc: iso(30 * HOUR), lineup: 22 }, { type: "race", start_utc: null, lineup: 22 }] }) },
      sprint: { facts: facts({ event: { id: "s", name: "Stub Grand Prix", round: 1, season: 2027, has_sprint: true }, sessions: sprintSessions }) },
      passed: { facts: facts({ sessions: [{ type: "qualifying", start_utc: iso(-30 * HOUR), lineup: 22 }, { type: "race", start_utc: iso(-6 * HOUR), lineup: 22 }] }) },
      drivers19: { facts: facts({ drivers: { active: 19, missing_api_id: [] } }) },
      drivers15: { facts: facts({ drivers: { active: 15, missing_api_id: [] } }) },
      noApi1: { facts: facts({ drivers: { active: 22, missing_api_id: ["ZZA"] } }) },
      noApi2: { facts: facts({ drivers: { active: 22, missing_api_id: ["ZZA", "ZZB"] } }) },
      smallLineup: { facts: facts({ sessions: [{ type: "qualifying", start_utc: iso(30 * HOUR), lineup: null }, { type: "race", start_utc: iso(54 * HOUR), lineup: 16 }] }) },
      changes1: { facts: facts({ substitutions: [{ out: "STR", in: "ZZR", sessions: ["qualifying", "race"] }] }) },
      changes2: { facts: facts({ substitutions: [{ out: "STR", in: "ZZR", sessions: ["race"] }, { out: "ALB", in: "ZZS", sessions: ["qualifying"] }] }) },
      penalties: { facts: facts({ penalties: [{ driver: "VER", session: "race", penalty_type: "places", places: 5 }, { driver: "HAM", session: "race", penalty_type: "pit_lane" }] }) },
      penalty1: { facts: facts({ penalties: [{ driver: "VER", session: "sprint", penalty_type: "back_of_grid" }] }) },
      pending: { facts: facts({ past_without_result: [{ event: "Stub Grand Prix", type: "qualifying", start_utc: iso(-2 * HOUR), pending: true }] }) },
      late: { facts: facts({ past_without_result: [{ event: "Stub Grand Prix", type: "sprint", start_utc: iso(-3 * HOUR), pending: false }] }) },
      veryLate: { facts: facts({ past_without_result: [{ event: "Stub Grand Prix", type: "race", start_utc: iso(-20 * HOUR), pending: false }] }) },
      importCannotFind: { facts: facts({ importer: { errors_24h: 2, last_log_at: iso(-5 * MIN),
        recent: [{ action: "error", detail: "Expected exactly one API race between 2027-03-12 and 2027-03-14, found 0." }] } }) },
      importOther: { facts: facts({ importer: { errors_24h: 1, last_log_at: iso(-5 * MIN), recent: [{ action: "error", detail: "Unmapped driver: zz" }] } }) },
      jobsUnknown: { facts: facts({ jobs: null }) },
      jobsMissing: { facts: facts({ jobs: [] }) },
      jobOff: { facts: facts({ jobs: jobs().map(function (j, i) { return i === 0 ? Object.assign({}, j, { active: false }) : j; }) }) },
      jobNeverRan: { facts: facts({ jobs: jobs().map(function (j, i) { return i === 0 ? Object.assign({}, j, { last_run: null }) : j; }) }) },
      jobOld: { facts: facts({ jobs: jobs().map(function (j, i) { return i === 0 ? Object.assign({}, j, { last_run: iso(-3 * HOUR) }) : j; }) }) },
      jobFailed: { facts: facts({ jobs: jobs().map(function (j, i) { return i === 0 ? Object.assign({}, j, { last_status: "failed" }) : j; }) }) },
      noDevices: { facts: facts({ players: { members: 4, predicted_this_weekend: 1, devices: 0, players_with_devices: 0 } }) },
      someDevices: { facts: facts({ players: { members: 4, predicted_this_weekend: 1, devices: 3, players_with_devices: 2 } }) },
      onePlayer: { facts: facts({ players: { members: 1, predicted_this_weekend: 0, devices: 1, players_with_devices: 1 } }) },
      seasonWaiting: { facts: facts({ season_picks: { season: 2027, drivers_loaded: false } }) },
      seasonOpenSome: { facts: facts({ season_picks: { season: 2027, drivers_loaded: true, is_open: true, late_open: false, picked: 2, lock_at: iso(30 * HOUR) } }) },
      seasonOpenAll: { facts: facts({ season_picks: { season: 2027, drivers_loaded: true, is_open: true, late_open: false, picked: 4, lock_at: iso(30 * HOUR) } }) },
      seasonLate: { facts: facts({ season_picks: { season: 2027, drivers_loaded: true, is_open: false, late_open: true, picked: 1, lock_at: iso(-HOUR), late_lock_at: iso(48 * HOUR) } }) },
      seasonNoTime: { facts: facts({ season_picks: { season: 2027, drivers_loaded: true, is_open: false, late_open: false, picked: 0, lock_at: null } }) },
      seasonClosed: { facts: facts({ season_picks: { season: 2027, drivers_loaded: true, is_open: false, late_open: false, picked: 3, lock_at: iso(-HOUR) } }) },
      ticked: { facts: facts(), manual: { entry: true, penalties: true } },
    };
    const names = Object.keys(cases);
    const out = await page.evaluate(function (input) {
      return input.names.map(function (n) {
        const c = input.cases[n];
        return window.LO_WEEKEND_CHECK.evaluate(c.facts, input.now, c.manual || {});
      });
    }, { names: names, cases: cases, now: NOW });
    const R = {};
    names.forEach(function (n, i) { R[n] = out[i]; });

    // the perfect weekend: only the two things nobody can check automatically are left to confirm
    expect.soft(R.perfect.groups.map(function (g) { return g.title; }), "groups").toEqual(
      ["Schedule and times", "Drivers and lineup", "Grid penalties", "Results and importer", "Players and reminders"]);
    expect.soft(R.perfect.counts, "perfect: counts").toEqual({ bad: 0, warn: 0, todo: 2, ok: R.perfect.counts.ok });
    row(R.perfect, "perfect", "ok", "All 2 sessions exist");
    row(R.perfect, "perfect", "ok", "Every session has a start time", "Next full-value deadline:");
    row(R.perfect, "perfect", "ok", "Every session has a start time", "(in 30 h 0 min)");
    row(R.perfect, "perfect", "ok", "22 active drivers for 2027");
    row(R.perfect, "perfect", "ok", "Every active driver has a results-API id");
    row(R.perfect, "perfect", "info", "No driver changes registered for this weekend");
    row(R.perfect, "perfect", "todo", "I compared the official entry list with the lineup");
    row(R.perfect, "perfect", "info", "No grid penalties registered for this weekend");
    row(R.perfect, "perfect", "todo", "I checked the announced penalties");
    row(R.perfect, "perfect", "ok", "Every finished session has an approved result");
    row(R.perfect, "perfect", "ok", "No importer errors for this weekend in the last 24 hours");
    row(R.perfect, "perfect", "info", "The importer has not logged anything yet");
    row(R.perfect, "perfect", "ok", "Results importer: ran 15 min ago");
    row(R.perfect, "perfect", "ok", "Session times sync: ran 6 h 0 min ago");
    row(R.perfect, "perfect", "ok", "Push reminders: ran 10 min ago");
    row(R.perfect, "perfect", "info", "4 players in the league; 4 predicted something for this weekend");
    row(R.perfect, "perfect", "ok", "All 4 players have reminders on", "6 devices in total.");

    // schedule and times
    row(R.noSessions, "noSessions", "bad", "Sessions missing", "Qualifying not in the database for Stub Grand Prix.");
    row(R.noTime, "noTime", "bad", "No start time for Race", "Predictions for these stay closed.");
    row(R.sprint, "sprint", "ok", "All 4 sessions exist", "Sprint weekend.");
    row(R.sprint, "sprint", "ok", "Every session has a start time", "(in 2 h 30 min)"); // the next deadline is Sprint Qualifying
    row(R.passed, "passed", "ok", "Every session has a start time", "All full-value deadlines for this weekend have passed");

    // drivers and lineup
    row(R.drivers19, "drivers19", "warn", "Only 19 active drivers for 2027", "A full grid is normally 20 or more.");
    row(R.drivers15, "drivers15", "bad", "Only 15 active drivers for 2027", "Load the season's drivers before the weekend.");
    row(R.noApi1, "noApi1", "warn", "1 active driver has no results-API id", "ZZA.");
    row(R.noApi2, "noApi2", "warn", "2 active drivers have no results-API id", "ZZA, ZZB.");
    row(R.smallLineup, "smallLineup", "bad", "The lineup is too small for Qualifying, Race", "Check the drivers and substitutions.");
    row(R.changes1, "changes1", "info", "1 driver change registered for this weekend", "STR → ZZR (Qualifying, Race)");
    row(R.changes2, "changes2", "info", "2 driver changes registered for this weekend", "STR → ZZR (Race), ALB → ZZS (Qualifying)");

    // grid penalties
    row(R.penalties, "penalties", "info", "2 grid penalties registered", "VER (Race, 5 places), HAM (Race, pit lane)");
    row(R.penalty1, "penalty1", "info", "1 grid penalty registered", "VER (Sprint, back of grid)");

    // results and importer
    row(R.pending, "pending", "warn", "Stub Grand Prix, Qualifying: result waiting for your approval", "Open the Results tab.");
    row(R.late, "late", "warn", "Stub Grand Prix, Sprint: no result yet", "It ended 3 h 0 min ago. The importer tries every 30 minutes.");
    row(R.veryLate, "veryLate", "bad", "Stub Grand Prix, Race: no result imported", "It ended 20 h 0 min ago.");
    noRow(R.pending, "pending", "Every finished session has an approved result");
    row(R.importCannotFind, "importCannotFind", "bad", "2 importer errors for this weekend in the last 24 hours",
      "The importer cannot find this weekend's race in the results API. Check the event's dates.");
    row(R.importCannotFind, "importCannotFind", "info", "Last importer log: 5 min ago");
    row(R.importOther, "importOther", "bad", "1 importer error for this weekend in the last 24 hours", "Unmapped driver: zz");

    // scheduled jobs
    row(R.jobsUnknown, "jobsUnknown", "info", "Scheduled jobs could not be read", "Supabase dashboard");
    row(R.jobsMissing, "jobsMissing", "bad", "Results importer: job not found", "import-results-every-30-min");
    row(R.jobsMissing, "jobsMissing", "bad", "Session times sync: job not found");
    row(R.jobsMissing, "jobsMissing", "bad", "Push reminders: job not found");
    row(R.jobOff, "jobOff", "bad", "Results importer: the job is switched off", "import-results-every-30-min");
    row(R.jobNeverRan, "jobNeverRan", "warn", "Results importer: no run recorded yet", "Scheduled */30 * * * *.");
    row(R.jobOld, "jobOld", "bad", "Results importer: last ran 3 h 0 min ago", "It should have run more recently");
    row(R.jobFailed, "jobFailed", "warn", "Results importer: the last run reported \u201cfailed\u201d", "Ran 15 min ago.");

    // players and reminders
    row(R.noDevices, "noDevices", "bad", "No reminder device registered", "Nobody will get reminders.");
    row(R.someDevices, "someDevices", "warn", "2 of 4 players have reminders on", "3 devices in total.");
    row(R.onePlayer, "onePlayer", "info", "1 player in the league; 0 predicted something for this weekend");
    row(R.onePlayer, "onePlayer", "ok", "All 1 players have reminders on");

    // season picks
    row(R.seasonWaiting, "seasonWaiting", "info", "Waiting for the season's drivers");
    expect.soft(R.seasonWaiting.groups.map(function (g) { return g.title; }), "season group").toContain("Season picks 2027");
    row(R.seasonOpenSome, "seasonOpenSome", "warn", "The season picks are open: 2 of 4 players have picked", "They close ");
    row(R.seasonOpenAll, "seasonOpenAll", "ok", "The season picks are open: 4 of 4 players have picked");
    row(R.seasonLate, "seasonLate", "info", "Late picks are open (half value): 1 of 4 players have picked", "They close ");
    row(R.seasonNoTime, "seasonNoTime", "info", "The season picks have no closing time yet");
    row(R.seasonClosed, "seasonClosed", "info", "The season picks are closed: 3 of 4 players picked");

    // the two manual confirmations
    row(R.ticked, "ticked", "ok", "I compared the official entry list with the lineup");
    row(R.ticked, "ticked", "ok", "I checked the announced penalties");
    expect.soft(R.ticked.counts.todo, "ticked: nothing left to confirm").toBe(0);

    // the counts add up: every problem and warning in a case is counted once
    expect.soft(R.noSessions.counts.bad, "noSessions: counted as a problem").toBeGreaterThanOrEqual(1);
    expect.soft(R.jobsMissing.counts.bad, "jobsMissing: three jobs").toBe(3);
  });
});

// ---------------------------------------------------------------- 2. the tab, against the real database
test.describe("the tab with real data", function () {
  test("a private test weekend is listed, checked, and its sessions, drivers, changes and penalties are reported", async function ({ page, context }) {
    await openCheck(page, context);
    await page.locator("#at-tab-check").click();
    await expect(page.locator("#at-pane-check")).toBeVisible();
    const select = page.locator("#ck-event");
    await expect(select.locator('option[value="' + event.id + '"]')).toHaveCount(1);
    await expect(select.locator('option[value="' + event.id + '"]')).toHaveText(/^Round \d+ · .+ \(2026\)$/);
    await select.selectOption(event.id);

    const summary = page.locator("#check-admin .ck-summary");
    await expect(summary).toContainText(event.name + " (round ");
    await expect(summary).toContainText(", 2026): ");
    await expect(summary).toHaveText(/Checked \d\d:\d\d\.$/);
    await expect(page.locator("#check-admin .ck-group h3")).toContainText(
      ["Schedule and times", "Drivers and lineup", "Grid penalties", "Results and importer", "Players and reminders"]);

    const rows = page.locator("#check-admin .ck-row");
    await expect(rows.filter({ hasText: "All 2 sessions exist" })).toHaveClass(/\bok\b/);
    await expect(rows.filter({ hasText: "Every session has a start time" })).toContainText("Next full-value deadline:");
    await expect(rows.filter({ hasText: /\d+ active drivers for 2026/ })).toHaveCount(1);
    await expect(rows.filter({ hasText: "No driver changes registered for this weekend" })).toHaveClass(/\binfo\b/);
    await expect(rows.filter({ hasText: "No grid penalties registered for this weekend" })).toHaveClass(/\binfo\b/);
    await expect(rows.filter({ hasText: "I compared the official entry list with the lineup" })).toHaveClass(/\btodo\b/);
    await expect(rows.filter({ hasText: "I checked the announced penalties" })).toHaveClass(/\btodo\b/);

    // whatever the database says, the number on the tab matches its spoken label (or there is no number and no label)
    const badge = page.locator("#at-tab-check .at-check-count");
    if (await badge.count() > 0) {
      const n = await badge.getAttribute("data-count");
      await expect(page.locator("#at-tab-check")).toHaveAttribute("aria-label", "Weekend check, " + n + " items need attention");
    } else {
      await expect(page.locator("#at-tab-check")).not.toHaveAttribute("aria-label", /.+/);
    }
  });
});

// ---------------------------------------------------------------- 3. the tab, with made-up facts
async function stubCheck(page, make) {
  const calls = [];
  await page.route(/\/rest\/v1\/rpc\/admin_weekend_check/, async function (route) {
    const body = route.request().postDataJSON();
    calls.push(body);
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(make(body)) });
  });
  return calls;
}

test.describe("the tab with made-up facts", function () {
  test("with nothing to fix there is no number on the tab; the two manual confirmations are remembered per weekend", async function ({ page, context }) {
    await stubCheck(page, function () { return facts(); });
    await openCheck(page, context);
    await page.locator("#at-tab-check").click();
    const summary = page.locator("#check-admin .ck-summary");
    await expect(summary).toHaveText(/^Stub Grand Prix \(round 1, 2027\): 2 to confirm\. Checked \d\d:\d\d\.$/);
    await expect(summary).toHaveClass(/\bwarn\b/);
    await expect(page.locator("#at-tab-check .at-check-count")).toHaveCount(0);
    await expect(page.locator("#at-tab-check")).not.toHaveAttribute("aria-label", /.+/);
    await expect(page.locator("#at-tab-check")).toHaveText("Weekend check");

    const entry = page.getByLabel("I compared the official entry list with the lineup");
    const penalties = page.getByLabel("I checked the announced penalties");
    await expect(entry).not.toBeChecked();
    await entry.check();
    await expect(summary).toContainText(": 1 to confirm.");
    await penalties.check();
    await expect(summary).toHaveText(/^Stub Grand Prix \(round 1, 2027\): everything is in place\. Checked \d\d:\d\d\.$/);
    await expect(summary).toHaveClass(/\bok\b/);

    await page.reload(); // the ticks are kept in this browser, per weekend
    await page.locator("#at-tab-check").click();
    await expect(page.getByLabel("I compared the official entry list with the lineup")).toBeChecked();
    await expect(page.getByLabel("I checked the announced penalties")).toBeChecked();
    await expect(page.locator("#check-admin .ck-summary")).toContainText("everything is in place");
  });

  test("problems and warnings put a number on the tab: kept out of its text, spoken as a label, drawn by the stylesheet", async function ({ page, context }) {
    await stubCheck(page, function () {
      return facts({
        drivers: { active: 19, missing_api_id: ["ZZA"] }, // two warnings
        players: { members: 4, predicted_this_weekend: 1, devices: 0, players_with_devices: 0 }, // one problem
      });
    });
    await openCheck(page, context);
    const tab = page.locator("#at-tab-check");
    const badge = tab.locator(".at-check-count");
    await expect(badge).toHaveCount(1);
    await expect(badge).toHaveAttribute("data-count", "3");
    await expect(badge).toHaveAttribute("aria-hidden", "true");
    await expect(badge).not.toHaveClass(/\bwarn\b/); // a problem makes it red
    await expect(tab).toHaveAttribute("aria-label", "Weekend check, 3 items need attention");
    await expect(tab).toHaveText("Weekend check"); // the number is not part of the tab's text
    expect(await badge.evaluate(function (el) { return window.getComputedStyle(el, "::before").content; })).toBe('"3"');
    await expect(page.locator("#at-tab-results .at-badge")).not.toHaveAttribute("data-count", /.+/); // the Results tab keeps its own badge
    await page.locator("#at-tab-check").click();
    await expect(page.locator("#check-admin .ck-summary")).toHaveText(/: 1 problem, 2 warnings, 2 to confirm\. Checked/);
    await expect(page.locator("#check-admin .ck-summary")).toHaveClass(/\bbad\b/);
  });

  test("only warnings make the number yellow, and fixing everything removes it and its label again", async function ({ page, context }) {
    let bad = true;
    await stubCheck(page, function () {
      return bad ? facts({ drivers: { active: 19, missing_api_id: [] }, players: { members: 4, predicted_this_weekend: 4, devices: 3, players_with_devices: 2 } }) : facts();
    });
    await openCheck(page, context);
    await page.locator("#at-tab-check").click();
    const tab = page.locator("#at-tab-check");
    await expect(tab.locator(".at-check-count")).toHaveClass(/\bwarn\b/);
    await expect(tab.locator(".at-check-count")).toHaveAttribute("data-count", "2");
    await expect(page.locator("#check-admin .ck-summary")).toHaveClass(/\bwarn\b/);

    bad = false; // the problem is fixed: "Check again" removes the number and the label
    await page.getByRole("button", { name: "Check again", exact: true }).click();
    await expect(tab.locator(".at-check-count")).toHaveCount(0);
    await expect(tab).not.toHaveAttribute("aria-label", /.+/);
  });

  test("'Check again' and the weekend list ask the database for the chosen weekend", async function ({ page, context }) {
    const calls = await stubCheck(page, function (input) {
      return facts({ event: Object.assign({}, facts().event, { id: input.p_event_id || "stub-2027" }) });
    });
    await openCheck(page, context);
    await page.locator("#at-tab-check").click();
    await expect(page.locator("#check-admin .ck-summary")).toContainText("Stub Grand Prix");
    expect(calls[0]).toEqual({ p_event_id: null }); // the first time the database picks the current or next weekend

    const options = page.locator("#ck-event option");
    await expect(options.nth(1)).toBeAttached(); // there are real weekends to choose from
    const second = await options.nth(1).getAttribute("value");
    await page.locator("#ck-event").selectOption(second);
    await expect.poll(function () { return calls[calls.length - 1].p_event_id; }).toBe(second);

    const before = calls.length;
    await page.getByRole("button", { name: "Check again", exact: true }).click();
    await expect.poll(function () { return calls.length; }).toBe(before + 1);
    expect(calls[calls.length - 1].p_event_id).toBe(second); // it checks the weekend that is selected
  });
});