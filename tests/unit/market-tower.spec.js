const { test, expect } = require("@playwright/test");
globalThis.window = globalThis.window || {};
require("../../market-fx.js");
const { moves } = globalThis.window.LO_FX;

const rows = [{ o_user: "b", o_total: 40 }, { o_user: "a", o_total: 30 }, { o_user: "c", o_total: 5 }];

test("standings changes: places, points and new players", () => {
  const out = moves({ a: { pos: 1, total: 30 }, b: { pos: 2, total: 15 } }, rows);
  expect(out.b).toEqual({ isNew: false, places: 1, points: 25 });
  expect(out.a).toEqual({ isNew: false, places: -1, points: 0 });
  expect(out.c.isNew).toBe(true);
});

test("a first visit or unchanged standings show nothing", () => {
  expect(moves(null, rows)).toEqual({});
  expect(moves({ b: { pos: 1, total: 40 }, a: { pos: 2, total: 30 }, c: { pos: 3, total: 5 } }, rows)).toEqual({});
});
