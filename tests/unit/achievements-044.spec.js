const { test, expect } = require("@playwright/test");
const fs = require("fs");
const path = require("path");
// a stand-in window only while loading, so that other tests in the same worker are not affected
const before = globalThis.window;
globalThis.window = before || {};
require("../../lo-achievements.js");
const ACH = globalThis.window.LO_ACH;
if (!before) { delete globalThis.window; }

test("every badge of migration 044 has a definition and a drawing", () => {
  const sql = fs.readFileSync(path.join(__dirname, "..", "..", "supabase", "044_market_achievements.sql"), "utf8");
  const keys = [...sql.matchAll(/^  \('([a-z_]+)', \d+, /gm)].map((m) => m[1]);
  expect(keys.length).toBe(17);
  for (const key of keys) {
    expect(ACH.BY_KEY[key], key).toBeTruthy();
    expect(ACH.badgeSvg(key, 1, false, 64), key).toContain("<svg");
  }
});
