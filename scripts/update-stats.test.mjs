// Run: node --test
import assert from "node:assert/strict";
import test from "node:test";
import { summarize } from "./update-stats.mjs";

const week = (...counts) => counts.map((contributionCount, weekday) => ({ weekday, contributionCount }));

test("streak runs across weeks, weekend share uses Saturday and Sunday", () => {
  const s = summarize([week(0, 0, 0, 0, 0, 1, 2), week(3, 1, 0, 1, 0, 0, 0)]);
  assert.deepEqual(s, {
    weekendPct: 63,
    busiestDay: "Sunday",
    total: 8,
    longest: 4,
    recent: [0, 0, 0, 0, 0, 1, 2, 3, 1, 0, 1, 0, 0, 0],
  });
});

test("an empty year gives zeros, not NaN", () => {
  const s = summarize([week(0, 0, 0)]);
  assert.deepEqual(s, { weekendPct: 0, busiestDay: "None yet", total: 0, longest: 0, recent: [0, 0, 0] });
});
