// Lights Out: season picks and season results through the API, as real signed-in players and an admin (T11d, LOCAL stack).
// Each test builds a throw-away season (tests/fixtures/test-season.js) and moves its Round 1 / Round 5 times to put the picks
// window in the state it needs. Errors are checked by their database code and exact wording.
const { test, expect } = require("@playwright/test");
const { Api, isPermissionDenied } = require("../fixtures/api");
const db = require("../fixtures/local-db");
const ts = require("../fixtures/test-season");
const seasonLock = require("../fixtures/season-lock");

test.describe.configure({ mode: "serial" });

const OWNER = "season-picks-api";
const OPEN = "now() + interval '2 days'";
const PAST = "now() - interval '1 day'";
const LATE_OPEN = "now() + interval '5 days'";

let api;
let season = null;

test.beforeAll(async function () {
  test.setTimeout(240000); // may have to wait for the browser season tests: only one file at a time may use seasons
  await seasonLock.acquireSeasonLock(OWNER);
  ts.deleteLeftovers();
  api = await Api.create();
});
test.afterEach(function () {
  if (season) { ts.deleteTestSeason(season); season = null; }
});
test.afterAll(async function () {
  ts.deleteLeftovers();
  seasonLock.releaseSeasonLock(OWNER);
  await api.dispose();
});

function ok(res) {
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res;
}
function expectRefused(res, code, message) {
  expect(res.status, JSON.stringify(res.body)).toBeGreaterThanOrEqual(400);
  expect([res.body.code, res.body.message]).toEqual([code, message]);
}
function save(user, s, driver, team) {
  return api.rpc("submit_season_prediction", { p_season: s.season, p_driver: driver, p_team: team }, user.token);
}
async function visibleTo(user, s) {
  const res = await api.get("season_predictions", "select=user_id&season=eq." + s.season, user.token);
  expect(res.status).toBe(200);
  return res.body.map(function (r) { return r.user_id; }).sort();
}
async function member(label) { return api.createMember(label); }
async function admin(label) {
  const user = await api.createMember(label);
  api.makeAdmin(user.id);
  return user;
}

test.describe("saving season picks", function () {
  test("a member saves, changes and saves again: one row, full value", async function () {
    season = ts.createTestSeason("api-save", { lock: OPEN });
    const user = await member("save");
    const [aaa, , ccc] = season.drivers;
    const first = ok(await save(user, season, aaa.id, "Alpha Racing"));
    expect(first.body).toBe(season.season);
    const read = async function () {
      const res = await api.get("season_predictions", "select=user_id,drivers_pick,constructors_pick,half_value&season=eq." + season.season, user.token);
      expect(res.status).toBe(200);
      return res.body;
    };
    expect(await read()).toEqual([{ user_id: user.id, drivers_pick: aaa.id, constructors_pick: "Alpha Racing", half_value: false }]);
    ok(await save(user, season, ccc.id, "Bravo Racing"));
    expect(await read()).toEqual([{ user_id: user.id, drivers_pick: ccc.id, constructors_pick: "Bravo Racing", half_value: false }]);
  });

  test("bad input is refused with the database's wording, and nothing is saved", async function () {
    season = ts.createTestSeason("api-bad", { lock: OPEN });
    const user = await member("bad");
    const [aaa] = season.drivers;
    expectRefused(await save(user, season, null, "Alpha Racing"), "22023", "Pick a driver and a team");
    expectRefused(await save(user, season, aaa.id, "   "), "22023", "Pick a driver and a team");
    expectRefused(await save(user, season, "2026-ver", "Alpha Racing"), "22023", "Unknown or inactive driver for this season");
    expectRefused(await save(user, season, aaa.id, "Ferrari"), "22023", "Unknown team for this season");
    db.psql("update public.drivers set is_active = false where id = " + db.literal(aaa.id));
    expectRefused(await save(user, season, aaa.id, "Alpha Racing"), "22023", "Unknown or inactive driver for this season");
    expectRefused(await api.rpc("submit_season_prediction", { p_season: 99999, p_driver: aaa.id, p_team: "Alpha Racing" }, user.token),
      "22023", "Unknown season");
    expect(ts.savedPick(user, season)).toBeNull();
  });

  test("someone who has not joined the group cannot pick", async function () {
    season = ts.createTestSeason("api-outsider", { lock: OPEN });
    const outsider = await api.signUp("outsider");
    expectRefused(await save(outsider, season, season.drivers[0].id, "Alpha Racing"), "42501", "Join the friends group before predicting");
  });

  test("the window follows the Round 1 times: unknown, open, then closed", async function () {
    season = ts.createTestSeason("api-window", { lock: "null" });
    const user = await member("window");
    const [aaa, , ccc] = season.drivers;
    expectRefused(await save(user, season, aaa.id, "Alpha Racing"), "55000", "Season predictions are not open yet");
    ts.moveLock(season, OPEN);
    ok(await save(user, season, aaa.id, "Alpha Racing"));
    ts.moveLock(season, PAST);
    expectRefused(await save(user, season, ccc.id, "Bravo Racing"), "55000", "Season predictions are closed");
    expect(ts.savedPick(user, season)).toBe(aaa.id + "|Alpha Racing|false"); // the saved pick is untouched
  });

  test("after the lock, only someone who joined after it can pick, at half value, until the late deadline", async function () {
    season = ts.createTestSeason("api-late", { lock: PAST, late: "now() + interval '3 days'" });
    const late = await member("late");
    const early = await member("early");
    ts.joinedLongAgo(early);
    const [aaa, , ccc] = season.drivers;

    ok(await save(late, season, aaa.id, "Alpha Racing"));
    expect(ts.savedPick(late, season)).toBe(aaa.id + "|Alpha Racing|true");
    expectRefused(await save(early, season, aaa.id, "Alpha Racing"), "55000", "Season predictions are closed");
    ok(await save(late, season, ccc.id, "Bravo Racing")); // may still change it until the late deadline
    expect(ts.savedPick(late, season)).toBe(ccc.id + "|Bravo Racing|true");

    ts.moveLate(season, PAST);
    expectRefused(await save(late, season, aaa.id, "Alpha Racing"), "55000", "Season predictions are closed");
    expect(ts.savedPick(late, season)).toBe(ccc.id + "|Bravo Racing|true");
  });
});

test.describe("who can read season picks", function () {
  test("your own always; group-mates' only after that player's window has closed; strangers' never", async function () {
    season = ts.createTestSeason("api-read", { lock: OPEN, late: LATE_OPEN });
    const a = await member("a");
    const b = await member("b");
    const stranger = await api.signUp("stranger");
    const [aaa, , ccc] = season.drivers;

    ok(await save(a, season, aaa.id, "Alpha Racing"));
    expect(await visibleTo(a, season)).toEqual([a.id]);
    expect(await visibleTo(b, season)).toEqual([]); // the window is still open
    expect(await visibleTo(stranger, season)).toEqual([]);
    const anonymous = await api.get("season_predictions", "select=user_id&season=eq." + season.season);
    expect(isPermissionDenied(anonymous)).toBe(true);

    ts.moveLock(season, PAST); // the main lock has passed, the late window is open
    const d = await member("d"); // joined after the lock: his pick is half value
    ok(await save(d, season, ccc.id, "Bravo Racing"));
    expect(await visibleTo(b, season)).toEqual([a.id]); // a's pick is closed, d's (half value) is not yet
    expect(await visibleTo(d, season)).toEqual([a.id, d.id].sort());
    expect(await visibleTo(stranger, season)).toEqual([]);

    ts.moveLate(season, PAST); // the late window has closed too
    expect(await visibleTo(b, season)).toEqual([a.id, d.id].sort());
    expect(await visibleTo(stranger, season)).toEqual([]);
  });
});

test.describe("the administrator's override", function () {
  test("only an admin can set a player's picks", async function () {
    season = ts.createTestSeason("api-adminonly", { lock: OPEN });
    const player = await member("player");
    const other = await member("other");
    const [aaa] = season.drivers;
    expectRefused(await api.rpc("admin_set_season_prediction",
      { p_user: other.id, p_season: season.season, p_driver: aaa.id, p_team: "Alpha Racing", p_reason: "Trying it" }, player.token),
      "42501", "Admins only");
    expect(ts.savedPick(other, season)).toBeNull();
  });

  test("an admin can set picks any time with a reason, the history is kept, and half value is decided by the join date", async function () {
    season = ts.createTestSeason("api-override", { lock: PAST, late: "now() - interval '1 hour'" }); // closed
    const boss = await admin("boss");
    const early = await member("early");
    ts.joinedLongAgo(early);
    const late = await member("late"); // joined after the lock
    const outsider = await api.signUp("outsider");
    const [aaa, , ccc] = season.drivers;
    const setPicks = function (user, driver, team, reason, who) {
      return api.rpc("admin_set_season_prediction",
        { p_user: user.id, p_season: season.season, p_driver: driver, p_team: team, p_reason: reason }, (who || boss).token);
    };

    expectRefused(await setPicks(early, aaa.id, "Alpha Racing", "ab"), "22023", "Give a reason for the change");
    expectRefused(await setPicks(early, aaa.id, "Alpha Racing", "  a "), "22023", "Give a reason for the change");
    expectRefused(await setPicks(outsider, aaa.id, "Alpha Racing", "Not in the group"), "22023", "That player is not in the group");
    expectRefused(await setPicks(early, "2026-ver", "Alpha Racing", "Wrong season"), "22023", "Unknown or inactive driver for this season");
    expectRefused(await setPicks(early, aaa.id, "Ferrari", "Wrong team"), "22023", "Unknown team for this season");
    expectRefused(await api.rpc("admin_set_season_prediction",
      { p_user: early.id, p_season: 99999, p_driver: aaa.id, p_team: "Alpha Racing", p_reason: "No such season" }, boss.token),
      "22023", "Unknown season or no drivers loaded");
    expect(ts.savedPick(early, season)).toBeNull();

    ok(await setPicks(early, aaa.id, "Alpha Racing", "Typo in the original pick"));
    ok(await setPicks(early, ccc.id, "Bravo Racing", "  Second correction  "));
    expect(ts.savedPick(early, season)).toBe(ccc.id + "|Bravo Racing|false"); // joined before the lock: full value

    ok(await setPicks(late, aaa.id, "Alpha Racing", "Added for a late joiner"));
    ok(await setPicks(late, ccc.id, "Bravo Racing", "Changed again"));
    expect(ts.savedPick(late, season)).toBe(ccc.id + "|Bravo Racing|true"); // joined after the lock: half value, kept

    const log = await api.get("season_prediction_log",
      "select=user_id,admin_id,action,old_pick,new_pick,reason&season=eq." + season.season + "&user_id=eq." + early.id + "&order=created_at.asc", boss.token);
    expect(log.status).toBe(200);
    expect(log.body).toEqual([
      { user_id: early.id, admin_id: boss.id, action: "set", old_pick: null,
        new_pick: { drivers_pick: aaa.id, constructors_pick: "Alpha Racing" }, reason: "Typo in the original pick" },
      { user_id: early.id, admin_id: boss.id, action: "set",
        old_pick: { drivers_pick: aaa.id, constructors_pick: "Alpha Racing" },
        new_pick: { drivers_pick: ccc.id, constructors_pick: "Bravo Racing" }, reason: "Second correction" },
    ]);
    const asMember = await api.get("season_prediction_log", "select=id&season=eq." + season.season, late.token);
    expect(asMember.status).toBe(200);
    expect(asMember.body).toEqual([]); // members cannot read the log
  });
});

// A season with four players whose picks score 110, 28, 12 (half value) and 40, and an approved result.
async function approvedSeason() {
  season = ts.createTestSeason("api-result", { lock: OPEN, late: LATE_OPEN }, { teams: 3 });
  const [aaa, bbb, ccc, , eee] = season.drivers;
  const boss = await admin("boss");
  const p1 = await member("p1");
  const p2 = await member("p2");
  const p3 = await member("p3");
  const p4 = await member("p4");
  ok(await save(p1, season, aaa.id, "Alpha Racing"));
  ok(await save(p2, season, ccc.id, "Charlie Racing"));
  ok(await save(p4, season, bbb.id, "Alpha Racing"));
  ts.moveLock(season, PAST);
  ok(await save(p3, season, eee.id, "Bravo Racing")); // joined after the lock: half value

  const saved = ok(await api.rpc("admin_save_season_result",
    { p_season: season.season, p_drivers: [aaa.id, ccc.id, eee.id], p_teams: ["Alpha Racing", "Bravo Racing", "Charlie Racing"] }, boss.token));
  const resultId = saved.body;
  const hidden = await api.get("season_results", "select=id&season=eq." + season.season, p1.token);
  expect(hidden.body).toEqual([]); // a pending result is invisible to members
  expectRefused(await api.rpc("admin_approve_season_result", { p_result_id: resultId }, boss.token),
    "55000", "Cannot approve: season picks are still open"); // the late window is still open
  ts.moveLate(season, PAST);
  ok(await api.rpc("admin_approve_season_result", { p_result_id: resultId }, boss.token));
  return { boss: boss, p1: p1, p2: p2, p3: p3, p4: p4, drivers: season.drivers, resultId: resultId };
}

async function seasonScores(user, s) {
  const res = await api.get("season_scores", "select=user_id,points,breakdown&season=eq." + s.season, user.token);
  expect(res.status).toBe(200);
  const byUser = {};
  res.body.forEach(function (r) { byUser[r.user_id] = r; });
  return byUser;
}

test.describe("the season result and its bonus", function () {
  test("an admin enters the result: validated, versioned, and a newer pending version replaces an older one", async function () {
    season = ts.createTestSeason("api-enter", { lock: OPEN }, { teams: 3 });
    const boss = await admin("boss");
    const player = await member("player");
    const [aaa, , ccc, , eee] = season.drivers;
    const teams = ["Alpha Racing", "Bravo Racing", "Charlie Racing"];
    const enter = function (drivers, teamList, who) {
      return api.rpc("admin_save_season_result", { p_season: season.season, p_drivers: drivers, p_teams: teamList }, (who || boss).token);
    };

    expectRefused(await enter([aaa.id, ccc.id, eee.id], teams, player), "42501", "Admins only");
    expectRefused(await api.rpc("admin_save_season_result", { p_season: 99999, p_drivers: [aaa.id, ccc.id, eee.id], p_teams: teams }, boss.token),
      "22023", "Unknown season");
    expectRefused(await enter([aaa.id, ccc.id], teams), "22023", "Give exactly three drivers and three teams");
    expectRefused(await enter([aaa.id, aaa.id, ccc.id], teams), "22023", "Each position needs a different driver and a different team");
    expectRefused(await enter([aaa.id, ccc.id, "2026-ver"], teams), "22023", "Unknown driver for this season");
    expectRefused(await enter([aaa.id, ccc.id, eee.id], ["Alpha Racing", "Bravo Racing", "Ferrari"]), "22023", "Unknown team for this season");
    expect(ts.resultStatuses(season)).toEqual([]);

    ok(await enter([aaa.id, ccc.id, eee.id], teams));
    expect(ts.resultStatuses(season)).toEqual(["1:pending"]);
    ok(await enter([ccc.id, aaa.id, eee.id], teams));
    expect(ts.resultStatuses(season)).toEqual(["1:superseded", "2:pending"]);
  });

  test("approval waits for the picks to close, then every pick is scored by the published rules", async function () {
    const s = await approvedSeason(); // also checks: pending is invisible, approval is refused while the late window is open
    expect(ts.resultStatuses(season)).toEqual(["1:approved"]);

    const approved = await api.get("season_results", "select=version,status,drivers_top3,constructors_top3&season=eq." + season.season, s.p1.token);
    expect(approved.body).toEqual([{ version: 1, status: "approved", drivers_top3: [s.drivers[0].id, s.drivers[2].id, s.drivers[4].id],
      constructors_top3: ["Alpha Racing", "Bravo Racing", "Charlie Racing"] }]);
    const outsider = await api.signUp("outsider");
    expect((await api.get("season_results", "select=id&season=eq." + season.season, outsider.token)).body).toEqual([]);

    const scores = await seasonScores(s.p1, season);
    expect(Object.keys(scores).length).toBe(4);
    // drivers' champion 60/20/10, constructors' champion 40/15/8, +10 for both champions, half value rounded down
    expect(scores[s.p1.id].points).toBe(110);
    expect(scores[s.p1.id].breakdown).toEqual({ drivers: 60, constructors: 40, double: 10, subtotal: 110, half: false, total: 110 });
    expect(scores[s.p2.id].points).toBe(28);
    expect(scores[s.p2.id].breakdown).toEqual({ drivers: 20, constructors: 8, double: 0, subtotal: 28, half: false, total: 28 });
    expect(scores[s.p3.id].points).toBe(12);
    expect(scores[s.p3.id].breakdown).toEqual({ drivers: 10, constructors: 15, double: 0, subtotal: 25, half: true, total: 12 });
    expect(scores[s.p4.id].points).toBe(40);
    expect(scores[s.p4.id].breakdown).toEqual({ drivers: 0, constructors: 40, double: 0, subtotal: 40, half: false, total: 40 });
    expect(Object.keys(await seasonScores(outsider, season))).toEqual([]); // outside the group nothing is visible

    // The bonus is in the player's XP, but a player with no scored session in the season is not on its leaderboard.
    const xp = await api.get("player_xp", "select=user_id,xp,session_xp,bonus_xp&user_id=eq." + s.p1.id, s.p2.token);
    expect(xp.body).toEqual([{ user_id: s.p1.id, xp: 110, session_xp: 0, bonus_xp: 110 }]);
    const board = await api.get("leaderboard", "select=user_id&season=eq." + season.season, s.p1.token);
    expect(board.body).toEqual([]);
  });

  test("a corrected result and an admin override both rescore at once, and only one result stays approved", async function () {
    const s = await approvedSeason();
    const [aaa, , ccc, , eee] = s.drivers;
    const teams = ["Bravo Racing", "Alpha Racing", "Charlie Racing"];

    const corrected = ok(await api.rpc("admin_save_season_result",
      { p_season: season.season, p_drivers: [ccc.id, aaa.id, eee.id], p_teams: teams }, s.boss.token));
    ok(await api.rpc("admin_approve_season_result", { p_result_id: corrected.body }, s.boss.token));
    expect(ts.resultStatuses(season)).toEqual(["1:superseded", "2:approved"]);
    let scores = await seasonScores(s.p1, season);
    expect(scores[s.p1.id].points).toBe(35); // aaa is 2nd (20) + Alpha is 2nd (15)
    expect(scores[s.p2.id].points).toBe(68); // ccc is 1st (60) + Charlie is 3rd (8)
    expect(scores[s.p3.id].points).toBe(25); // eee 3rd (10) + Bravo 1st (40) = 50, half value
    expect(scores[s.p4.id].points).toBe(15); // bbb nowhere + Alpha 2nd (15)

    ok(await api.rpc("admin_set_season_prediction",
      { p_user: s.p4.id, p_season: season.season, p_driver: ccc.id, p_team: "Bravo Racing", p_reason: "Pick was lost" }, s.boss.token));
    scores = await seasonScores(s.p1, season);
    expect(scores[s.p4.id].points).toBe(110); // ccc 1st (60) + Bravo 1st (40) + both champions (10), joined before the lock for full value
    expect(scores[s.p1.id].points).toBe(35); // nobody else changed
  });

  test("a pending result can be rejected once; a rejected or approved one cannot be approved or rejected again", async function () {
    season = ts.createTestSeason("api-reject", { lock: PAST }, { teams: 3 });
    const boss = await admin("boss");
    const player = await member("player");
    const [aaa, , ccc, , eee] = season.drivers;
    const entered = ok(await api.rpc("admin_save_season_result",
      { p_season: season.season, p_drivers: [aaa.id, ccc.id, eee.id], p_teams: ["Alpha Racing", "Bravo Racing", "Charlie Racing"] }, boss.token));
    const id = entered.body;

    expectRefused(await api.rpc("admin_reject_season_result", { p_result_id: id }, player.token), "42501", "Admins only");
    ok(await api.rpc("admin_reject_season_result", { p_result_id: id }, boss.token));
    expect(ts.resultStatuses(season)).toEqual(["1:rejected"]);
    expectRefused(await api.rpc("admin_reject_season_result", { p_result_id: id }, boss.token), "22023", "Season result not found or not pending");
    expectRefused(await api.rpc("admin_approve_season_result", { p_result_id: id }, boss.token), "22023", "Season result not found or not pending");
    expect((await api.get("season_scores", "select=user_id&season=eq." + season.season, player.token)).body).toEqual([]);
  });

  test("the admin overview shows the season with its picks, points and approved result, and refuses everyone else", async function () {
    const s = await approvedSeason();
    const overview = ok(await api.rpc("admin_season_overview", {}, s.boss.token));
    const entry = overview.body.find(function (e) { return e.season === season.season; });
    expect(entry).toBeTruthy();
    expect([entry.closed, entry.picks_count, entry.picks.length, entry.pending]).toEqual([true, 4, 4, null]);
    expect(entry.approved.version).toBe(1);
    expect(entry.approved.approved_by_name).toBe(s.boss.displayName);
    const points = {};
    entry.picks.forEach(function (p) { points[p.user_id] = p.points; });
    expect([points[s.p1.id], points[s.p2.id], points[s.p3.id], points[s.p4.id]]).toEqual([110, 28, 12, 40]);
    expectRefused(await api.rpc("admin_season_overview", {}, s.p1.token), "42501", "Admins only");
  });
});