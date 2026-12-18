import test from "node:test";
import assert from "node:assert/strict";
import { savingsFlows, savingsYear } from "./src/savingsData.js";

const day = "2026-03-01";
const bank = (kind, cents) => ({
  account: "Løn",
  merchant: "Overførsel",
  kind,
  rows: [{ day, cents }],
});
const book = {
  savings: {
    accounts: {
      pay: { name: "Løn", selected: false },
      budget: { name: "Budget", selected: false },
      a: { name: "Opsparing", selected: true },
      b: { name: "Ferie", selected: true },
    },
    transfers: [
      ["pay", "a", 50001],
      ["a", "pay", 20002],
      ["a", "b", 123],
      ["pay", "budget", 152],
    ].map(([sender, recipient, cents]) => ({ day, sender, recipient, cents })),
    groups: {
      one: bank("cash", 1000),
      two: bank("withdraw", 2000),
      three: bank("invest", 5000),
      four: bank("divest", 7000),
      five: bank("", 99999),
      six: bank("nordnet", 33001),
    },
  },
  investments: [],
  investment_aliases: { n: "Pension" },
};

test("count only transfers across the savings boundary and selected excluded rows", () => {
  const { rows, nordnetDKK } = savingsFlows(book);
  assert.equal(nordnetDKK, false);
  assert.equal(rows.length, 7);
  const { months, total } = savingsYear(rows, "2026", "DKK");
  assert.deepEqual(total, {
    cash: 28999,
    investment: 31001,
    net: 60000,
    deposits: 89002,
    withdrawals: 29002,
  });
  assert.equal(months[2].net, 60000);
  assert.equal(months[1].rows.length, 0);
});

test("use Nordnet bookings once, preserving signed reversals and currency boundaries", () => {
  const investments = [
    ["deposit", 33001],
    ["withdrawal", -35000],
    ["deposit", -150],
    ["buy", -5000],
    ["sell", 1000],
    ["holding", 8000],
    ["dividend", 900],
    ["interest", 200],
    ["deposit", 2323, "EUR"],
  ].map(([kind, cents, currency = "DKK"]) => ({
    kind,
    cents,
    currency,
    day: "2027-01-02",
    depot: "n",
  }));
  const { rows, nordnetDKK } = savingsFlows({ ...book, investments });
  assert(nordnetDKK);
  assert.equal(rows[0].title, "Nordnet · Pension");
  assert.equal(savingsYear(rows, "2026", "DKK").total.investment, -2000);
  assert.equal(savingsYear(rows, "2027", "DKK").total.net, -2149);
  assert.equal(savingsYear(rows, "2027", "EUR").months[0].net, 2323);
  assert.equal(savingsYear(rows, "2026", "EUR").total.net, 0);
});

test("moving existing savings into a brokerage changes the split but not net savings", () => {
  for (const imported of [false, true]) {
    const { rows } = savingsFlows({
      ...book,
      savings: {
        ...book.savings,
        transfers: [],
        groups: {
          one: { ...bank("nordnet", 3000), sender: "a" },
          two: { ...bank("invest", 5000), sender: "a" },
        },
      },
      investments: imported
        ? [{ day, currency: "DKK", kind: "deposit", cents: 3000, depot: "n" }]
        : [],
    });
    const { total } = savingsYear(rows, "2026", "DKK");
    assert.equal(total.cash, -8000);
    assert.equal(total.investment, 8000);
    assert.equal(total.net, 0);
  }
});

test("individual choices apply once and override a shared transfer type, including opting out", () => {
  const group = bank("cash", 10000);
  group.rows.push(
    { day, cents: 1500, kind: "invest" },
    { day, cents: 4500, kind: "" },
  );
  const data = {
    ...book,
    savings: { accounts: {}, transfers: [], groups: { group } },
  };
  const results = () =>
    savingsYear(savingsFlows(data).rows, "2026", "DKK").total;
  assert.equal(results().cash, 10000);
  assert.equal(results().investment, 1500);
  group.kind = "";
  assert.equal(results().cash, 0);
  assert.equal(results().net, 1500);
});
