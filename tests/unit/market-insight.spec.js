const { test, expect } = require("@playwright/test");
require("../../market-insight.js");

const events = [{ id: "e1", round: 1, name: "Test Grand Prix" }];
const sessions = ["sprint", "qualifying", "race"].map((t) => ({ id: t, event_id: "e1", session_type: t }));
const drivers = [{ id: "a", code: "AAA", team_name: "T" }, { id: "b", code: "BBB", team_name: "T" }];

test("2027 points follow the fantasy scoring rules", () => {
  const out = globalThis.LO_INSIGHT.compute(events, sessions, [
    { session_id: "sprint", data: { top8: ["b", "a"] } },
    { session_id: "qualifying", data: { q3_order: ["a"] } },
    { session_id: "race", data: { top8: ["a"], fastest_lap: "b" } },
  ], drivers);
  expect(out.count).toBe(2);
  expect(out.races).toBe(1);
  expect(out.drivers.AAA.points).toBe(7 + 25 + 5);
  expect(out.drivers.BBB.points).toBe(8 + 2);
  expect(out.constructors.T.points).toBe(7 + 8 + 25);
  expect(globalThis.LO_INSIGHT.average(out.drivers.AAA.points, out.races)).toBe(37);
});

test("no approved results means nothing counted", () => {
  const out = globalThis.LO_INSIGHT.compute(events, sessions, [], drivers);
  expect(out.count).toBe(0);
  expect(out.races).toBe(0);
  expect(globalThis.LO_INSIGHT.average(10, out.races)).toBeNull();
  expect(globalThis.LO_INSIGHT.average(null, 1)).toBeNull();
});

test("sprint results do not count as completed Grand Prix races", () => {
  const out = globalThis.LO_INSIGHT.compute(events, sessions, [
    { session_id: "sprint", data: { top8: ["a"] } },
  ], drivers);
  expect(out.count).toBe(1);
  expect(out.races).toBe(0);
  expect(globalThis.LO_INSIGHT.average(out.drivers.AAA.points, out.races)).toBeNull();
});

test("form tallies count Grands Prix and flag a missing pole", () => {
  const out = globalThis.LO_INSIGHT.compute(events, sessions, [
    { session_id: "sprint", data: { top8: ["a"] } },
    { session_id: "race", data: { top8: ["a"], dnf_drivers: ["b"] } },
  ], drivers);
  expect(out.drivers.AAA.wins).toBe(1);
  expect(out.drivers.AAA.weekends[1]).toBe(8 + 25);
  expect(out.drivers.BBB.retired).toBe(1);
  expect(out.latest).toBe("Test GP");
  expect(out.polePending).toEqual(["Test GP"]);
});
