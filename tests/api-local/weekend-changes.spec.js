// Lights Out: driver substitutions and grid penalties through the real API (T9, no browser).
// The database rules are tested in depth by the SQL tests 031, 034 and 037; this file checks the same features from the outside, as
// the admin page and the predictions page use them: who can do what, what each session reports, what players are told, and that a
// saved prediction is never damaged. The weekend is a private test event (retired, not deleted, afterwards: these records are
// append-only by design, so the weekend they refer to can never be removed).
//   sprint_qualifying  started an hour ago      (cannot be changed any more)
//   sprint             no confirmed start time  (needs an explicit confirmation)
//   qualifying         in 3 days
//   race               in 4 days
const { test, expect } = require("@playwright/test");
const { Api } = require("../fixtures/api");
const db = require("../fixtures/local-db");
const t = require("../fixtures/test-event");
const w = require("../fixtures/weekend");

test.describe.configure({ mode: "default" });

let api;
let event;
let admin;
let alice;   // has saved predictions that include Stroll
let bob;     // has saved nothing
let reserve;
let substitutionId;
let q;
let race;
let sprint;
let sprintQ;

const RACE_WITH_STR = Object.assign({}, t.RACE_PICKS, { top8: t.TOP8.slice(0, 7).concat([t.D("str")]) });

async function lineup(session, user) {
  const res = await api.rpc("prediction_form_lineup", { p_session_id: session }, user.token);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
}

// prediction_form_lineup returns { use, lineup: [driver ids], changes: [...], penalties: [...], stand_ins: { withdrawn id: replacement id } }

test.beforeAll(async function () {
  api = await Api.create();
  event = t.createTestEvent("wk", { sprint_qualifying: "now() - interval '1 hour'", sprint: "null", qualifying: "now() + interval '3 days'", race: "now() + interval '4 days'" });
  sprintQ = event.sessions.sprint_qualifying;
  sprint = event.sessions.sprint;
  q = event.sessions.qualifying;
  race = event.sessions.race;
  admin = await api.createMember("admin");
  api.makeAdmin(admin.id);
  alice = await api.createMember("alice");
  bob = await api.createMember("bob");
  reserve = w.newReserve();
  expect((await api.rpc("submit_prediction", { p_session_id: race, p_picks: RACE_WITH_STR }, alice.token)).status).toBeLessThan(300);
  expect((await api.rpc("submit_prediction", { p_session_id: q, p_picks: t.QUALI_PICKS }, alice.token)).status).toBeLessThan(300);
});

test.afterAll(async function () {
  w.retireTestEvent(event);
  await api.dispose();
});

test.describe.serial("substitutions", function () {
  test("the preview tells the admin what each session allows", async function () {
    const res = await api.rpc("admin_preview_substitution", { p_event_id: event.id, p_out_driver: t.D("str"), p_in_driver: null }, admin.token);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const by = {};
    res.body.sessions.forEach(function (s) { by[s.session_id] = s; });
    expect(by[sprintQ].timing, "already started").toBe("taken_place");
    expect(by[sprintQ].eligible).toBe(false);
    expect(by[sprint].timing, "no start time").toBe("unknown");
    expect(by[sprint].needs_confirmation).toBe(true);
    expect(by[sprint].default_selected).toBe(false);
    for (const id of [q, race]) {
      expect(by[id].eligible, id).toBe(true);
      expect(by[id].default_selected, id).toBe(true);
      expect(by[id].predictions, "Alice has saved a prediction here").toBe(1);
    }
  });

  test("a substitution is refused for a session that has started, for an unconfirmed unknown time, and for bad input", async function () {
    const base = { p_event_id: event.id, p_out_driver: t.D("str"), p_in_driver: null, p_new_driver: reserve.spec, p_session_ids: [race], p_confirm_unknown: [], p_note: "e2e" };
    const cases = [
      [{ p_session_ids: [sprintQ] }, "The sprint_qualifying session has already taken place and cannot be changed"],
      [{ p_session_ids: [sprint] }, "The sprint session has no confirmed start time: confirm it explicitly to include it"],
      [{ p_session_ids: [] }, "Select at least one session"],
      [{ p_out_driver: "2026-zzz" }, "Unknown outgoing driver for this season"],
      [{ p_new_driver: null, p_in_driver: t.D("ver") }, "The replacement is already in the lineup for the race session"]
    ];
    for (const [change, message] of cases) {
      const res = await api.rpc("admin_register_substitution", Object.assign({}, base, change), admin.token);
      expect(res.status, message).toBeGreaterThanOrEqual(400);
      expect(res.body.message).toBe(message);
    }
  });

  test("registering for Qualifying and the Race works, and tells how many players were notified", async function () {
    const res = await w.registerSubstitution(api, admin, event, "str", reserve, [q, race]);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.sessions.slice().sort()).toEqual([q, race].sort());
    expect(res.body.new_driver_id).toBe(reserve.id);
    expect(res.body.notified, "only Alice had a prediction affected").toBe(1);
    substitutionId = res.body.substitution_id;
  });

  test("each session's lineup follows: replaced where chosen, untouched elsewhere", async function () {
    for (const user of [alice, bob]) {
      const raceLineup = await lineup(race, user);
      expect(raceLineup.lineup, "Stroll is out of the Race lineup").not.toContain(t.D("str"));
      expect(raceLineup.lineup, "the reserve is in").toContain(reserve.id);
      expect(raceLineup.lineup.length, "still 22 drivers").toBe(22);
      expect(raceLineup.changes.length).toBe(1);
      expect(raceLineup.changes[0].kind).toBe("substitution");
      expect(raceLineup.changes[0].out.code).toBe("STR");
      expect(raceLineup.changes[0].in.code).toBe(reserve.code);
      expect((await lineup(q, user)).lineup).toContain(reserve.id);
    }
    for (const id of [sprintQ, sprint]) {
      const other = await lineup(id, bob);
      expect(other.lineup, "an unchanged session keeps Stroll").toContain(t.D("str"));
      expect(other.lineup).not.toContain(reserve.id);
      expect(other.changes).toEqual([]);
    }
  });

  test("a saved prediction that includes the withdrawn driver is kept exactly as saved", async function () {
    const saved = await api.get("predictions", "select=picks&user_id=eq." + alice.id + "&session_id=eq." + race, alice.token);
    expect(saved.body[0].picks.top8).toEqual(RACE_WITH_STR.top8);
    const again = await api.rpc("submit_prediction", { p_session_id: race, p_picks: RACE_WITH_STR }, alice.token);
    expect(again.status, "saving the same picks again must still work: " + JSON.stringify(again.body)).toBeLessThan(300);
    const lineupForAlice = await lineup(race, alice);
    expect(lineupForAlice.stand_ins[t.D("str")], "Alice's lineup remembers who replaced him").toBe(reserve.id);
  });

  test("a player with nothing saved cannot predict the withdrawn driver, but can predict the replacement", async function () {
    const withOld = Object.assign({}, RACE_WITH_STR);
    const refused = await api.rpc("submit_prediction", { p_session_id: race, p_picks: withOld }, bob.token);
    expect(refused.status).toBeGreaterThanOrEqual(400);
    const withNew = Object.assign({}, RACE_WITH_STR, { top8: t.TOP8.slice(0, 7).concat([reserve.id]) });
    const accepted = await api.rpc("submit_prediction", { p_session_id: race, p_picks: withNew }, bob.token);
    expect(accepted.status, JSON.stringify(accepted.body)).toBeLessThan(300);
  });

  test("the player whose prediction was affected is told, once, and can mark it read", async function () {
    const mine = await api.get("player_notifications", "select=id,kind,payload,read_at", alice.token);
    expect(mine.status).toBe(200);
    const notices = mine.body.filter(function (n) { return n.kind === "substitution"; });
    expect(notices.length).toBe(1);
    expect(notices[0].payload.out.code).toBe("STR");
    expect(notices[0].payload.your_sessions.slice().sort()).toEqual(["qualifying", "race"]);
    expect(notices[0].read_at).toBeNull();

    const others = await api.get("player_notifications", "select=id", bob.token);
    expect(others.body, "a player with no affected prediction is not notified").toEqual([]);

    const mark = await api.rpc("mark_notifications_read", { p_ids: [notices[0].id] }, alice.token);
    expect(mark.status, JSON.stringify(mark.body)).toBeLessThan(300);
    const after = await api.get("player_notifications", "select=read_at&id=eq." + notices[0].id, alice.token);
    expect(after.body[0].read_at).not.toBeNull();
  });

  test("a partial revert restores only the chosen session, and a revert needs a reason and a live substitution", async function () {
    const noReason = await api.rpc("admin_revert_substitution", { p_substitution_id: substitutionId, p_reason: "", p_session_ids: [race], p_confirm_unknown: [] }, admin.token);
    expect(noReason.body.message).toBe("A reason is required");

    const ok = await api.rpc("admin_revert_substitution", { p_substitution_id: substitutionId, p_reason: "Reserve was not needed", p_session_ids: [race], p_confirm_unknown: [] }, admin.token);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.reverted_sessions).toEqual([race]);
    const raceLineup = await lineup(race, bob);
    expect(raceLineup.lineup).toContain(t.D("str"));
    expect(raceLineup.lineup).not.toContain(reserve.id);
    expect(raceLineup.changes.map(function (c) { return c.status; }), "the page is told it was reverted").toContain("reverted");
    expect((await lineup(q, bob)).lineup, "Qualifying is still substituted").toContain(reserve.id);

    const twice = await api.rpc("admin_revert_substitution", { p_substitution_id: substitutionId, p_reason: "again", p_session_ids: [race], p_confirm_unknown: [] }, admin.token);
    expect(twice.status).toBeGreaterThanOrEqual(400);
    expect(twice.body.message).toBe("Nothing to revert: this substitution no longer applies to any session that has not taken place");
  });

  test("the history can only grow: the database refuses to change or delete it", async function () {
    expect(w.refusedAsAppendOnly("delete from public.driver_substitutions"), "delete substitutions").toBe(true);
    expect(w.refusedAsAppendOnly("update public.driver_substitutions set note = 'tampered'"), "update substitutions").toBe(true);
    expect(w.refusedAsAppendOnly("delete from public.driver_substitution_sessions"), "delete session rows").toBe(true);
    expect(w.refusedAsAppendOnly("update public.driver_substitution_sessions set session_id = session_id"), "update session rows").toBe(true);
  });
});

test.describe.serial("grid penalties", function () {
  let penaltyId;

  test("a penalty is refused for Qualifying, for a session that has started, for an unconfirmed unknown time, and for bad input", async function () {
    const cases = [
      [q, "ver", {}, "A grid penalty applies to a Sprint or a Race"],
      [sprintQ, "ver", {}, "A grid penalty applies to a Sprint or a Race"],
      [sprint, "ver", {}, "The sprint session has no confirmed start time: confirm it explicitly to register a penalty"],
      [race, "ver", { type: "bogus" }, "Choose the penalty type"],
      [race, "ver", { places: null }, "Enter the number of grid places (1 to 22)"],
      [race, "ver", { reason: "" }, "The reason or official information is required"],
      [race, "zzz", {}, "The driver is not in the lineup for this session"]
    ];
    for (const [session, driver, details, message] of cases) {
      const res = await w.registerPenalty(api, admin, session, driver, details);
      expect(res.status, message).toBeGreaterThanOrEqual(400);
      expect(res.body.message).toBe(message);
    }
  });

  test("registering a penalty works, notifies the players who predicted that session, and leaves their predictions alone", async function () {
    const res = await w.registerPenalty(api, admin, race, "ver");
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.notified, "Alice and Bob both predicted the Race").toBe(2);
    penaltyId = res.body.penalty_id;

    const saved = await api.get("predictions", "select=picks&user_id=eq." + alice.id + "&session_id=eq." + race, alice.token);
    expect(saved.body[0].picks.top8, "a penalty never touches a saved prediction").toEqual(RACE_WITH_STR.top8);
    const notices = await api.get("player_notifications", "select=kind&kind=eq.grid_penalty", alice.token);
    expect(notices.body.length).toBe(1);
  });

  test("every group member can see the penalty, and the Race page reports it", async function () {
    const rows = await api.get("grid_penalties", "select=entry_type,driver_id,penalty_type,places,original_position,adjusted_position,reason&session_id=eq." + race, bob.token);
    expect(rows.status).toBe(200);
    expect(rows.body).toEqual([{ entry_type: "penalty", driver_id: t.D("ver"), penalty_type: "places", places: 5, original_position: 2, adjusted_position: 7, reason: "Unsafe release" }]);
    const l = await lineup(race, bob);
    expect(l.penalties.length, "the Race lineup carries the penalty").toBe(1);
    expect(l.penalties[0].driver_id || (l.penalties[0].driver && l.penalties[0].driver.id)).toBe(t.D("ver"));
    expect((await lineup(q, bob)).penalties, "Qualifying carries none").toEqual([]);
  });

  test("a penalty can be revoked once, with a reason, and the history keeps both entries", async function () {
    const noReason = await api.rpc("admin_revoke_grid_penalty", { p_penalty_id: penaltyId, p_reason: "", p_replacement: null }, admin.token);
    expect(noReason.body.message).toBe("A reason is required");
    const ok = await api.rpc("admin_revoke_grid_penalty", { p_penalty_id: penaltyId, p_reason: "Stewards withdrew the penalty", p_replacement: null }, admin.token);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.revocation_id).toBeTruthy();
    const again = await api.rpc("admin_revoke_grid_penalty", { p_penalty_id: penaltyId, p_reason: "again", p_replacement: null }, admin.token);
    expect(again.body.message).toBe("This penalty has already been revoked");

    const rows = await api.get("grid_penalties", "select=entry_type,revokes_id&session_id=eq." + race + "&order=registered_at", bob.token);
    expect(rows.body.map(function (r) { return r.entry_type; }).sort()).toEqual(["penalty", "revocation"]);
    expect(rows.body.filter(function (r) { return r.entry_type === "revocation"; })[0].revokes_id).toBe(penaltyId);
  });

  test("the penalty history is append-only", async function () {
    expect(w.refusedAsAppendOnly("delete from public.grid_penalties"), "delete").toBe(true);
    expect(w.refusedAsAppendOnly("update public.grid_penalties set reason = 'tampered'"), "update").toBe(true);
  });

  test("only an admin can register or revoke", async function () {
    const res = await w.registerPenalty(api, bob, race, "nor");
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.body.message).toBe("Admins only");
    const sub = await w.registerSubstitution(api, bob, event, "nor", w.newReserve(), [race]);
    expect(sub.body.message).toBe("Admins only");
  });
});
