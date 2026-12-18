import test from "node:test";
import assert from "node:assert/strict";
import { monthlyProgress, parseGoal } from "./src/goalData.js";

test("Danish monthly limits keep øre and distinguish zero from removal", () => {
  assert.equal(parseGoal(" 1.230,05 "), 123005);
  assert.equal(parseGoal("200,5"), 20050);
  assert.equal(parseGoal("0"), 0);
  assert.equal(parseGoal(" "), null);
  for (const value of ["-1", "1.2", "1,002", "1e2", "∞", "90071992547409,92"])
    assert.ok(Number.isNaN(parseGoal(value)));
});

test("goals use net spending and show overages first without negative or overflowing bars", () => {
  const report = {
    count: 3,
    categories: {
      Food: { total: 75 },
      Travel: { total: -50 },
      Other: { total: 20 },
    },
  };
  assert.deepEqual(
    monthlyProgress({ Food: 100, Travel: 100, Other: 0 }, report),
    [
      { key: "Other", spent: 20, limit: 0, remaining: -20, fraction: 1 },
      { key: "Food", spent: 75, limit: 100, remaining: 25, fraction: 0.75 },
      { key: "Travel", spent: -50, limit: 100, remaining: 150, fraction: 0 },
    ],
  );
  assert.deepEqual(monthlyProgress({}, report), []);
});

test("category filters distinguish a quiet category from a missing month", () => {
  const report = { count: 0, categories: {}, category_filter: ["Food"] };
  const goals = { Food: 200, Travel: 100 };
  assert.deepEqual(monthlyProgress(goals, report), [
    { key: "Food", spent: null, limit: 200, remaining: null, fraction: 0 },
  ]);
  assert.deepEqual(monthlyProgress(goals, { ...report, has_activity: true }), [
    { key: "Food", spent: 0, limit: 200, remaining: 200, fraction: 0 },
  ]);
});
