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

test("Market and hidden achievements have individual artwork in the shared badge style", () => {
  const marketKeys = ["market_points", "big_haul", "top_market", "loyal_manager"];
  const hiddenKeys = [
    "set_and_forget", "panic_buyer", "participation_trophy", "backmarkers", "family_business",
    "jinx", "broken_crystal_ball", "second_thoughts", "deja_vu", "commitment_issues", "contrarian"
  ];
  for (const key of marketKeys) {
    const svg = ACH.badgeSvg(key, 3, false, 64);
    expect(svg, key).toContain('d="M14 2H62V58L50 70H2V14Z"');
  }
  expect(ACH.badgeSvg("session_winner", 3, false, 64)).toContain('d="M14 2H62V58L50 70H2V14Z"');
  for (const key of hiddenKeys) {
    expect(ACH.BY_KEY[key], key).toMatchObject({ hidden: true });
    const svg = ACH.badgeSvg(key, 3, false, 112);
    expect(svg, key).toContain("<svg");
    expect(svg, key).toContain(ACH.COLORS.secret);
  }
  expect(ACH.badgeSvg("market_points", 3, false, 64)).not.toContain(ACH.COLORS.secret);
  const customKeys = marketKeys.concat(hiddenKeys);
  const artwork = customKeys.map((key) => ACH.badgeSvg(key, 3, false, 64));
  expect(new Set(artwork).size).toBe(customKeys.length);
});
