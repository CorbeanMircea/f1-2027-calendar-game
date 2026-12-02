// Lights Out: what a player sees when the admin changes the weekend (T9, browser tests against the LOCAL stack).
// A driver is replaced for Qualifying and the Race, a grid penalty is registered, then the substitution is reverted for the Race.
// Alice saved predictions that include the driver BEFORE he was replaced; Bob has saved nothing. The Sprint is left alone.
// The weekend is a private test event; it is retired (not deleted) afterwards because these records are append-only.
const { test, expect } = require("../fixtures/app");
const { Api } = require("../fixtures/api");
const p = require("../fixtures/predict");
const t = require("../fixtures/test-event");
const w = require("../fixtures/weekend");

test.describe.configure({ mode: "default" });

let api;
let event;
let admin;
let alice;
let bob;
let reserve;
let substitutionId;
let race;
let quali;
let sprint;

const TOP8_WITH_STR = t.TOP8.slice(0, 7).concat([t.D("str")]);
const RACE_WITH_STR = Object.assign({}, t.RACE_PICKS, { top8: TOP8_WITH_STR });

function reserveTile(scope) {
  return scope.getByRole("button", { name: new RegExp("^Reserve " + reserve.code + ", ") });
}

test.beforeAll(async function () {
  api = await Api.create();
  event = t.createTestEvent("wkui", { sprint: "now() + interval '2 days'", qualifying: "now() + interval '3 days'", race: "now() + interval '4 days'" });
  race = { id: event.sessions.race, eventId: event.id };
  quali = { id: event.sessions.qualifying, eventId: event.id };
  sprint = { id: event.sessions.sprint, eventId: event.id };
  admin = await api.createMember("admin");
  api.makeAdmin(admin.id);
  alice = await api.createMember("alice");
  bob = await api.createMember("bob");
  reserve = w.newReserve();

  expect((await api.rpc("submit_prediction", { p_session_id: race.id, p_picks: RACE_WITH_STR }, alice.token)).status).toBeLessThan(300);
  expect((await api.rpc("submit_prediction", { p_session_id: quali.id, p_picks: t.QUALI_PICKS }, alice.token)).status).toBeLessThan(300);

  const sub = await w.registerSubstitution(api, admin, event, "str", reserve, [quali.id, race.id]);
  expect(sub.status, JSON.stringify(sub.body)).toBe(200);
  substitutionId = sub.body.substitution_id;
  const pen = await w.registerPenalty(api, admin, race.id, "ver");
  expect(pen.status, JSON.stringify(pen.body)).toBe(200);
});

test.afterAll(async function () {
  w.retireTestEvent(event);
  await api.dispose();
});

test.describe.serial("the predictions page after the weekend has changed", function () {
  test("an affected session announces the substitution", async function ({ page, context }) {
    await p.loginAs(context, bob);
    await p.openSession(page, race);
    const strip = page.locator(".weekend-changes");
    await expect(strip).toContainText("Weekend changes");
    await expect(strip).toContainText("STR Lance Stroll is replaced by " + reserve.code + " Reserve " + reserve.code + " for this session");
  });

  test("a grid penalty is announced, and the page says it changes the grid only", async function ({ page, context }) {
    await p.loginAs(context, bob);
    await p.openSession(page, race);
    const strip = page.locator(".weekend-changes");
    await expect(strip).toContainText("Grid penalty: VER Max Verstappen, 5-place grid penalty (from P2 to P7). Unsafe release.");
    await expect(strip).toContainText("A grid penalty changes the starting grid only. Your saved prediction and the scoring rules are not affected.");
  });

  test("a session that was not changed shows no changes and still offers every driver", async function ({ page, context }) {
    await p.loginAs(context, bob);
    await p.openSession(page, sprint);
    await expect(page.locator(".weekend-changes")).toHaveText("");
    await expect(p.driver(page.locator("#pick-fields"), "str")).toBeEnabled();
  });

  test("a player with nothing saved is not offered the replaced driver, only his replacement", async function ({ page, context }) {
    await p.loginAs(context, bob);
    await p.openSession(page, race);
    await expect(p.driver(p.step(page, "Top 8"), "str")).toHaveCount(0);
    await expect(reserveTile(p.step(page, "Top 8"))).toBeVisible();
    await expect(reserveTile(p.step(page, "Fastest lap"))).toBeVisible();
    await expect(p.driver(p.step(page, "Fastest lap"), "str"), "not as a fastest-lap choice").toHaveCount(0);
  });

  test("a saved Race prediction that includes the replaced driver stays, and the player is told so", async function ({ page, context }) {
    await p.loginAs(context, alice);
    await p.openSession(page, race);
    await expect(page.locator("#pick-status")).toHaveText("Prediction saved");
    await expect(page.getByText("Your saved prediction includes STR Lance Stroll, who is no longer in the lineup.")).toBeVisible();
    await expect(page.getByText("It stays saved and still counts, whatever you decide.")).toBeVisible();
    await expect(page.getByText("To change it, remove STR and choose " + reserve.code)).toBeVisible();
    const slots = await page.locator("button.slot").evaluateAll(function (buttons) { return buttons.map(function (b) { return b.getAttribute("aria-label"); }); });
    expect(slots[7], "position 8 is marked withdrawn").toMatch(/^Position 8: Lance Stroll \(withdrawn\)/);
    const saved = await api.get("predictions", "select=picks&user_id=eq." + alice.id + "&session_id=eq." + race.id, alice.token);
    expect(saved.body[0].picks.top8, "nothing was changed by looking").toEqual(TOP8_WITH_STR);
  });

  test("removing the replaced driver and choosing his replacement saves the new pick", async function ({ page, context }) {
    await p.loginAs(context, alice);
    await p.openSession(page, race);
    await page.getByRole("button", { name: /^Remove Lance Stroll/ }).click();
    await expect(page.locator("#pick-status")).toHaveText("7 of 8 selected");
    await reserveTile(p.step(page, "Top 8")).click();
    await expect(page.locator("#pick-status")).toHaveText("Ready to save");
    await p.save(page);
    await p.expectSaved(page);
    const saved = await api.get("predictions", "select=picks&user_id=eq." + alice.id + "&session_id=eq." + race.id, alice.token);
    expect(saved.body[0].picks.top8[7]).toBe(reserve.id);
    await p.openSession(page, race);
    await expect(page.getByText("no longer in the lineup")).toHaveCount(0);
  });

  test("in a ranking, one tap swaps in the replacement in the form only; saving keeps it", async function ({ page, context }) {
    await p.loginAs(context, alice);
    await p.openSession(page, quali);
    await expect(page.getByText("Your saved prediction includes STR Lance Stroll, who is no longer in the lineup.")).toBeVisible();
    await expect(page.getByText("took his place. You can swap him in, then save.")).toBeVisible();

    await page.getByRole("button", { name: new RegExp("Use " + reserve.code + " instead of STR", "i") }).click();
    await expect(page.locator("#pred-message")).toHaveText("Swapped in the form only. Save your prediction to keep this change.");
    const before = await api.get("predictions", "select=picks&user_id=eq." + alice.id + "&session_id=eq." + quali.id, alice.token);
    expect(before.body[0].picks.q1_out, "nothing is saved until Save is pressed").toContain(t.D("str"));

    await p.save(page);
    await p.expectSaved(page);
    const after = await api.get("predictions", "select=picks&user_id=eq." + alice.id + "&session_id=eq." + quali.id, alice.token);
    expect(after.body[0].picks.q1_out).toContain(reserve.id);
    expect(after.body[0].picks.q1_out).not.toContain(t.D("str"));
  });

  test("after the admin reverts the substitution for the Race, the page says so and offers the original driver again", async function ({ page, context }) {
    const rev = await api.rpc("admin_revert_substitution", { p_substitution_id: substitutionId, p_reason: "Reserve was not needed", p_session_ids: [race.id], p_confirm_unknown: [] }, admin.token);
    expect(rev.status, JSON.stringify(rev.body)).toBe(200);

    await p.loginAs(context, bob);
    await p.openSession(page, race);
    await expect(page.locator(".weekend-changes")).toContainText("The replacement of STR Lance Stroll by " + reserve.code + " Reserve " + reserve.code + " was reverted for this session.");
    await expect(p.driver(p.step(page, "Top 8"), "str")).toBeEnabled();
    await expect(reserveTile(p.step(page, "Top 8"))).toHaveCount(0);
  });
});
