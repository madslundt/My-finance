import assert from "node:assert/strict";
import test from "node:test";
import { sortTransactions } from "./src/transactionSort.js";

const rows = [
  { merchant: "Øst", category: "Other", day: "2026-02-01", cents: 100 },
  { merchant: "Åby", category: "Gifts", day: "2026-01-31", cents: -50 },
  { merchant: "Vest", category: "Groceries", day: "2026-02-01", cents: 2000 },
];
const labels = { Groceries: "Dagligvarer", Gifts: "Gaver", Other: "Andet" };

test("sort by displayed descriptions, Danish labels, dates and signed amounts", () => {
  for (const [key, order] of Object.entries({
    merchant: [2, 0, 1],
    category: [0, 2, 1],
    cents: [2, 0, 1],
    day: [1, 0, 2],
  })) {
    const sorted = (desc) => sortTransactions(rows, labels, { key, desc });
    assert.deepEqual(
      sorted(false),
      order.map((i) => rows[i]),
    );
    // Equal dates keep the ledger's original order in either direction.
    assert.deepEqual(
      sorted(true),
      (key === "day" ? [0, 2, 1] : order.toReversed()).map((i) => rows[i]),
    );
  }
});
