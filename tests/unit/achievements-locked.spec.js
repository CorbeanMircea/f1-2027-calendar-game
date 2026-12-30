const { test, expect } = require("@playwright/test");

const fs = require("fs");
const path = require("path");
const vm = require("vm");

// run both browser scripts in their own sandbox with a stand-in window and document
const sandbox = { window: {}, document: { getElementById: () => null } };
vm.createContext(sandbox);
for (const file of ["lo-achievements.js", "account-achievements.js"]) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "..", file), "utf8"), sandbox);
}
const A = sandbox.window.LO_ACH;
const { withLocked } = sandbox.window.LO_ACH_PAGE;

const locked = (key) => ({ achievement: key, progress: 0, level: 0 });

test("a new player sees all 18 public badges in order and no hidden ones", () => {
  const sixShownToday = ["season_points", "leader", "market_points", "big_haul", "top_market", "loyal_manager"];
  const rows = withLocked(sixShownToday.map(locked), A.DEFS);
  expect(rows.length).toBe(18);
  expect(Array.from(rows, (r) => r.achievement)).toEqual(Array.from(A.DEFS, (d) => d.key));
  expect(rows.every((r) => r.level === 0 && !A.BY_KEY[r.achievement].hidden)).toBe(true);
  expect(withLocked([], A.DEFS).length).toBe(18);
});

test("real progress and earned hidden badges are kept", () => {
  const earned = { achievement: "season_points", progress: 620, level: 1, next_target: 1000 };
  const hidden = { achievement: "jinx", progress: 1, level: 1 };
  const rows = withLocked([earned, hidden], A.DEFS);
  expect(rows.find((r) => r.achievement === "season_points")).toBe(earned);
  expect(rows.length).toBe(19);
  expect(rows[18]).toBe(hidden);
});
