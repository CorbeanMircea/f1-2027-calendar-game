const { test, expect } = require("../fixtures/base");
const path = require("path");

test("Value Map compares two assets in a responsive, keyboard-friendly radar chart", async function ({ page }) {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto("/market.html");
  await page.setContent(
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/market-market.css">' +
    '<details class="mk-insight" open><summary>Compare</summary><select id="mk-ca"></select><select id="mk-cb"></select><div id="mk-cmp-out"></div>' +
    '<section class="mk-value-map"><h3 id="mk-map-heading">Value Map</h3><select id="mk-map-year"><option value="2027">2027</option><option value="2026">2026</option></select>' +
    '<p id="mk-map-note"></p><div id="mk-map-out"></div></section></details>'
  );
  await page.addScriptTag({ path: path.join(__dirname, "..", "..", "market-insight.js") });
  await page.evaluate(function () {
    var assets = [
      { asset_id: "ver", kind: "driver", code: "VER", name: "Max Verstappen", team: "Red Bull", price_tenths: 330 },
      { asset_id: "nor", kind: "driver", code: "NOR", name: "Lando Norris", team: "McLaren", price_tenths: 294 }
    ];
    window.openedAsset = null;
    window.LO_INSIGHT.render({
      assets: assets,
      points: function (asset, year) { return year === 2026 ? (asset.asset_id === "ver" ? 341 : 284) : (asset.asset_id === "ver" ? 88 : 92); },
      races: function (year) { return year === 2026 ? 23 : 6; },
      has2027: true,
      money: function (tenths) { return "$" + (tenths / 10).toFixed(1) + "M"; },
      color: function (team) { return team === "Red Bull" ? "#e10600" : "#ff8000"; },
      open: function (id) { window.openedAsset = id; }
    });
  });

  await expect(page.locator(".mk-insight")).toHaveCount(1);
  await expect(page.locator("#mk-map-heading")).toHaveText("Value Map");
  await expect(page.locator(".mk-radar-label")).toHaveCount(4);
  await expect(page.locator(".mk-radar-key")).toHaveCount(2);
  await expect(page.locator(".mk-cmp")).toContainText("2026 avg points / race");
  await expect(page.locator(".mk-map-scale-legend")).toContainText("center = 0");
  await expect(page.locator(".mk-map-scale-legend")).toContainText("outer ring = pair best");
  await expect(page.locator(".mk-map-scale-legend")).toContainText("Price fit: cheaper");

  await page.locator(".mk-insight > summary").click();
  await expect(page.locator("#mk-map-out")).toBeHidden();
  await page.locator(".mk-insight > summary").click();

  const marker = page.locator(".mk-radar-point-1").first();
  await expect(marker).toHaveAttribute("tabindex", "0");
  await expect(marker).toHaveAttribute("aria-label", "NOR: 92 pts");
  await expect(marker.locator("title")).toHaveText("NOR: 92 pts");
  await marker.hover();
  await expect(marker).toHaveCSS("stroke-width", "3px");

  for (const width of [320, 393, 768, 1024, 1440]) {
    await page.setViewportSize({ width: width, height: 800 });
    const overflow = await page.locator(".mk-radar").evaluate(function (chart) {
      const box = chart.viewBox.baseVal;
      return chart.scrollWidth > chart.clientWidth || Array.from(chart.querySelectorAll(".mk-radar-label")).some(function (label) {
        const rect = label.getBBox();
        return rect.x < 0 || rect.y < 0 || rect.x + rect.width > box.width || rect.y + rect.height > box.height;
      });
    });
    expect(overflow, "radar chart and labels should fit at " + width + "px").toBe(false);
  }

  await page.locator("#mk-map-year").selectOption("2027");
  await expect(page.locator(".mk-radar")).toHaveAttribute("aria-label", /for 2027/);
  await page.getByRole("button", { name: "VER Max Verstappen" }).click();
  expect(await page.evaluate(function () { return window.openedAsset; })).toBe("ver");
});
