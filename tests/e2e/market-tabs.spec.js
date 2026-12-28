const { test, expect } = require("../fixtures/base");
const fs = require("fs");
const path = require("path");

// the tab keys live in market.js, which needs a signed-in player: here a small stand-in for Supabase is enough
const stub = `window.APP_CONFIG={SUPABASE_URL:"x",SUPABASE_PUBLISHABLE_KEY:"y"};
const q={select(){return this},eq(){return this},in(){return this},order(){return this},then(r){return Promise.resolve({data:[]}).then(r)}};
window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{user:{id:"u"}}}})},from:()=>q,
rpc:async n=>({data:n==="fantasy_market_state"?{state:"disabled",budget_tenths:1000,assets:[],roster:{}}:[]})})};`;

test("arrow, Home and End keys move between the Market tabs", async ({ page }) => {
  const root = path.join(__dirname, "..", "..");
  await page.goto("/market.html");
  const html = fs.readFileSync(path.join(root, "market.html"), "utf8").replace(/<script[\s\S]*?<\/script>/g, "");
  await page.setContent(html);
  await page.addScriptTag({ content: stub });
  await page.addScriptTag({ path: path.join(root, "market.js") });
  await expect(page.locator("#mk-content")).toBeVisible();
  await page.locator("#mk-tab-garage").focus();
  for (const [key, id] of [["ArrowRight", "market"], ["End", "weekend"], ["ArrowRight", "garage"], ["ArrowLeft", "weekend"], ["Home", "garage"]]) {
    await page.keyboard.press(key);
    await expect(page.locator("#mk-tab-" + id)).toBeFocused();
    await expect(page.locator("#mk-tab-" + id)).toHaveAttribute("aria-selected", "true");
  }
  await expect(page.locator("#mk-tab-weekend")).toHaveAttribute("tabindex", "-1");
});
