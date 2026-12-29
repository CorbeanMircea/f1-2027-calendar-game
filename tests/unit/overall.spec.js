const { test, expect } = require("@playwright/test");
globalThis.window = globalThis.window || {};
require("../../lo-overall.js");

test("overall table adds both games, keeps market-only players and shares ranks on a tie", () => {
  const rows = globalThis.window.LO_OVERALL.merge(
    [{ user_id: "a", display_name: "Ann", total_points: 50 }, { user_id: "b", display_name: "Bob", total_points: 20 }],
    [{ o_user: "b", o_name: "Bob", o_total: 40 }, { o_user: "c", o_name: "Cat", o_total: 50 }]);
  expect(rows.map((r) => [r.display_name, r.total_points, r.rank])).toEqual([["Bob", 60, 1], ["Ann", 50, 2], ["Cat", 50, 2]]);
});
