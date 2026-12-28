const { test, expect } = require("@playwright/test");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const stats = JSON.parse(read("data/stats-2026.json"));
const sum = (list, key) => list.reduce((total, row) => total + row[key], 0);

test.describe("2026 stats file", () => {
  test("records the completed Grand Prix count for per-race averages", () => {
    expect(stats.meta.raceCount).toBe(23);
  });

  test("covers exactly the seeded 2027 drivers and teams", () => {
    const seed = read("supabase/maintenance/seed_2027_drivers.sql");
    const rows = [...seed.matchAll(/'2027-([A-Z]{3})', 2027, '[A-Z]{3}', '[^']+',\s*'([^']+)'/g)];
    expect(Object.keys(stats.drivers).sort()).toEqual(rows.map((r) => r[1]).sort());
    expect(Object.keys(stats.constructors).sort()).toEqual([...new Set(rows.map((r) => r[2]))].sort());
  });

  test("season totals add up over 23 rounds", () => {
    const drivers = Object.values(stats.drivers);
    expect(sum(drivers, "wins")).toBe(23);
    expect(sum(drivers, "podiums")).toBe(69);
  });

  test("a higher position never has fewer points", () => {
    for (const group of [stats.drivers, stats.constructors]) {
      const rows = Object.values(group).sort((a, b) => a.position - b.position);
      rows.slice(1).forEach((row, i) => expect(row.points).toBeLessThanOrEqual(rows[i].points));
    }
  });
});
