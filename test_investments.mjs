import assert from "node:assert/strict";
import test from "node:test";
import { investmentData, cashFlows } from "./src/investmentData.js";

const holding = (batch, day, depot, cents, gain) => ({
  batch,
  day,
  depot,
  kind: "holding",
  currency: "DKK",
  cents,
  details: { gain },
});
const rows = [
  holding(1, "2026-01-03", "A", 1000, 25),
  holding(1, "2026-01-03", "A", 1100, 45),
  holding(3, "2026-03-03", "A", 1800, -80),
  holding(2, "2026-02-03", "B", 200, 50),
  { day: "2026-02-02", kind: "buy", currency: "DKK", cents: -1000 },
  { day: "2026-03-03", kind: "dividend", currency: "USD", cents: 130 },
];
test("use one complete snapshot per depot as of the period end without future or stale positions", () => {
  const feb = investmentData(rows, { start: "2026-02-01", end: "2026-02-28" });
  assert.equal(feb.value, 2300);
  assert.equal(feb.gain, 120);
  assert.deepEqual(
    feb.history.map((s) => s.batch),
    [2],
  );
  assert.deepEqual(
    feb.transactions.map((t) => t.kind),
    ["buy"],
  );
  const all = investmentData(rows, { start: "2026-01-01", end: "2026-03-31" });
  assert.equal(all.value, 2000);
  assert.equal(all.gain, -30);
  assert.deepEqual(
    all.positions.map((r) => r.batch),
    [3, 2],
  );
  assert.deepEqual(
    all.history.map((s) => s.value),
    [1800, 200, 2100],
  );
  assert.equal(
    investmentData(rows, { start: "2025-01-01", end: "2025-12-31" }).positions
      .length,
    0,
  );
});
test("trades and snapshot values never contribute to investment income", () => {
  const totals = cashFlows(rows);
  assert.equal(totals.get("DKK").buy, -1000);
  assert.equal(totals.get("DKK").dividend, 0);
  assert.equal(totals.get("USD").dividend, 130);
  assert.equal(totals.get("DKK").holding, undefined);
});
