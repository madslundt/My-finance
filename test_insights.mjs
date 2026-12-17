import { areaPath, spendingSeries } from "./src/spendingChart.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { calendarPeriod, periodParams } from "./src/periods.js";
import { reportParams, spendingInsights, costInCents } from "./src/insights.js";

const dec = calendarPeriod("month", "2026-12-17");
const range = reportParams(dec, "previous", "2026-12-17");
const file = {
  source: "CSV",
  account: "A",
  start: "2026-11-01",
  end: "2026-12-17",
};
const purchase = (
  day,
  cents,
  category = "Dining & takeaway",
  merchant = "Café",
) => ({ merchant, category, cents, day: "2026-" + day });
function analyze(rows, imports = [file], dates = range) {
  const part = (start, end) =>
    rows.filter((r) => !r.excluded && r.day >= start && r.day <= end);
  const sum = (items) => items.reduce((s, r) => s + r.cents, 0);
  const now = part(dates.start, dates.end),
    last = part(dates.previous_start, dates.previous_end);
  return spendingInsights({
    rows,
    imports,
    report: {
      ...dates,
      count: now.length,
      total: sum(now),
      last: last.length ? sum(last) : null,
    },
  });
}

test("elapsed periods stop at today and never run past a shorter comparison", () => {
  assert.equal(
    reportParams(
      calendarPeriod("month", "2026-02-28"),
      "previous",
      "2026-02-28",
    ).previous_end,
    "2026-01-28",
  );
  assert.deepEqual(range, {
    start: "2026-12-01",
    end: "2026-12-17",
    previous_start: "2026-11-01",
    previous_end: "2026-11-17",
  });
  assert.equal(
    reportParams(
      calendarPeriod("month", "2024-03-30"),
      "previous",
      "2024-03-30",
    ).previous_end,
    "2024-02-29",
  );
  assert.equal(
    reportParams(dec, "year", "2026-12-17").previous_end,
    "2025-12-17",
  );
  assert.deepEqual(
    reportParams(dec, "previous", "2027-01-03"),
    periodParams(dec),
  );
  const custom = { ...dec, kind: "custom" };
  assert.deepEqual(
    reportParams(custom, "previous", "2026-12-17"),
    periodParams(custom),
  );
});

test("focus is the biggest contributor to the change, with exact matching purchases", () => {
  const rows = [
    purchase("12-01", 22001),
    purchase("12-08", 26000, undefined, " CAFÉ "),
    purchase("11-04", 21000),
    purchase("12-17", 70000, "Shopping", "Butik"),
    purchase("11-17", 69999, "Shopping", "Butik"),
    { ...purchase("12-16", 400000), excluded: "Manual" },
    purchase("11-18", 123000),
    purchase("12-18", 124000),
  ];
  const { focus, example, direction } = analyze(rows);
  assert.equal(direction, 1);
  assert.deepEqual(focus.current, rows.slice(0, 2));
  assert.deepEqual(focus.previous, [rows[2]]);
  assert.equal(focus.total - focus.last, 27001);
  assert.equal(example.baseline, 24001);
});

test("decreases include shops with no current spending and refunds reduce net spend", () => {
  const { direction, focus, example } = analyze([
    purchase("12-03", 6000),
    purchase("12-05", 9000),
    purchase("12-06", -5000),
    purchase("11-16", 20000, "Travel", "Færge"),
  ]);
  assert.equal(direction, -1);
  assert.equal(focus.name, "Færge");
  assert.equal(focus.total, 0);
  assert.equal(example, null);
  assert.equal(
    analyze([purchase("12-01", 20000), purchase("12-03", -15000)]).focus.total,
    5000,
  );
});

test("a gap on one account suppresses trends, but current purchase examples remain", () => {
  const rows = [
    purchase("11-04", 10000),
    purchase("12-02", 11000),
    purchase("12-13", 13000),
  ];
  const imports = [
    file,
    { ...file, account: "B", end: "2026-11-10" },
    { ...file, account: "B", start: "2026-11-12" },
  ];
  const result = analyze(rows, imports);
  assert.equal(result.comparable, false);
  assert.equal(result.direction, 0);
  assert.equal(result.example.baseline, 12000);
  imports[2].start = "2026-11-11";
  assert.equal(analyze(rows, imports).comparable, true);
  assert.equal(analyze(rows.slice(1)).comparable, false);
  assert.equal(analyze([]).example, null);
});

test("overlapping ranges count shared rows once on each side", () => {
  const result = analyze(
    [
      purchase("11-27", 11000),
      purchase("12-05", 13000),
      purchase("12-16", 18000),
    ],
    [file],
    reportParams(dec, "week", "2026-12-17"),
  );
  assert.equal(result.focus.total, 31000);
  assert.equal(result.focus.last, 24000);
});

test("exact comparisons join bank and statement coverage for the same account", () => {
  const rows = [purchase("11-04", 100), purchase("12-14", 150)];
  const imports = [
    { ...file, end: "2026-11-30" },
    { ...file, source: "Danske Bank", account: "a", start: "2026-12-01" },
    { ...file, source: "Bank Norwegian", end: "2026-12-15" },
    { ...file, source: "Bank Norwegian · API", start: "2026-12-15" },
  ];
  assert.equal(analyze(rows, imports).direction, 1);
  imports[3].start = "2026-12-17";
  assert.equal(analyze(rows, imports).comparable, false);
});

test("no invented saving for a one-off, mixed categories, same-day or fixed expenses", () => {
  const r = purchase("12-01", 12345);
  for (const rows of [
    [r],
    [r, r],
    [r, purchase("12-02", 12000, "Shopping")],
    [purchase("12-01", 3400, "Housing"), purchase("12-04", 3400, "Housing")],
  ]) {
    assert.equal(analyze(rows).example, null);
  }
});

test("grocery examples use an observed smaller basket and subscriptions use the latest charge", () => {
  const { example } = analyze([
    purchase("12-02", 400, "Groceries"),
    purchase("12-06", 16000, "Groceries"),
    purchase("12-11", 34000, "Groceries"),
  ]);
  assert.equal(example.baseline, 16800);
  assert.equal(example.alternative, 16000);
  assert.equal(
    analyze([
      purchase("12-08", 12900, "Subscriptions"),
      purchase("12-02", 9900, "Subscriptions"),
    ]).example.baseline,
    12900,
  );
});

test("replacement costs accept Danish decimals and reject invalid amounts", () => {
  for (const [input, expected] of [
    ["0", 0],
    ["80,50", 8050],
    [" 0.5 ", 50],
    ["12,99", 1299],
    ["", null],
    ["-99", null],
    ["1,234", null],
    ["1e4", null],
  ])
    assert.equal(costInCents(input), expected);
});

test("historical comparisons use calendar months or weekday-aligned windows", () => {
  for (const kind of ["month", "year", "quarter", "week"]) {
    const period = calendarPeriod(kind, "2026-12-17");
    const params = reportParams(period, "history", "2026-12-17");
    assert.equal(params.baseline, kind === "week" ? "days" : "months");
    assert.equal(params.end, "2026-12-17");
  }
  assert.equal(
    periodParams({ ...dec, kind: "all" }, "history").baseline,
    "all",
  );
  assert.equal(
    periodParams({ ...dec, kind: "custom" }, "history").baseline,
    "months",
  );
  assert.equal(
    periodParams({ ...dec, kind: "custom", start: "2026-12-09" }, "history")
      .baseline,
    "days",
  );
});

test("merchant evidence uses the historical weights, including a partial final month", () => {
  const rows = [
    purchase("12-01", 10000),
    purchase("11-04", 6000),
    purchase("11-07", -1000),
    purchase("10-22", 2000),
    purchase("09-02", 5000),
    { ...purchase("11-04", 30000), excluded: "Manual" },
  ];
  const segment = (day) => ({
    samples: ["11", "10", "09"].map((m, i) => ({
      start: "2026-" + m + "-01",
      end: "2026-" + m + "-" + day,
      weight: [0.5, 0.3, 0.2][i],
    })),
  });
  const baseline = {
    complete: true,
    total: 7600,
    segments: [segment("30"), segment("17")],
  };
  const report = { ...range, baseline, count: 1, total: 10000, last: 90000 };
  const { focus, direction, comparable } = spendingInsights({ rows, report });
  assert.equal(comparable, true);
  assert.equal(direction, 1);
  assert.equal(focus.last, 7600);
  assert.deepEqual(focus.previous, rows.slice(1, 5));
  baseline.complete = false;
  assert.equal(spendingInsights({ rows, report }).direction, 0);
  report.baseline = { complete: true, total: null, segments: [] };
  const limited = spendingInsights({ rows, report });
  assert.equal(limited.comparable, false);
  assert.equal(limited.reference, null);
  assert.deepEqual(limited.focus.previous, []);
});

test("a quiet category can show a decrease when the rest of the period has data", () => {
  const report = {
    ...range,
    total: 0,
    count: 0,
    last: 1200,
    has_activity: true,
  };
  const rows = [purchase("11-04", 1200, "Groceries")];
  const result = spendingInsights({ rows, report, imports: [file] });
  assert.equal(result.direction, -1);
  assert.equal(result.focus.total, 0);
  assert.equal(result.focus.last, 1200);
  report.has_activity = false;
  assert.equal(
    spendingInsights({ rows, report, imports: [file] }).comparable,
    false,
  );
});

test("colored bands reconcile with the net line, including gaps and refunds crossing zero", () => {
  const rows = [
    purchase("12-01", 10000, "Groceries"),
    purchase("12-03", 5000, "Shopping"),
    purchase("12-04", -12500, "Groceries"),
    purchase("12-04", 12500, "Shopping"),
    purchase("12-11", 6000, "Groceries"),
    { ...purchase("12-03", 1000000, "Excluded"), excluded: "Manual" },
    purchase("11-29", 8000, "Earlier"),
    purchase("12-18", 9999, "Future"),
  ];
  const book = { rows, imports: [file] };
  const { points, bands, min, max } = spendingSeries(
    range.start,
    range.end,
    book,
    true,
  );
  assert.deepEqual(
    bands.map((b) => b.category),
    ["Shopping", "Groceries"],
  );
  assert.deepEqual(
    points.map((p) => p.day),
    [0, 1, 2, 3, 9, 10, 16],
  );
  assert.equal(min, -2500);
  assert.equal(max, 21000);
  assert.equal(points.at(-1).value, 21000);
  const identity = (v) => v;
  assert.equal(
    areaPath(bands[1].values, identity, identity).match(/M/g).length,
    2,
  );
  for (const [i, p] of points.entries()) {
    let plus = 0,
      minus = 0;
    for (const band of bands) {
      const v = band.values[i];
      assert.deepEqual([v.day, v.positive, v.negative], [p.day, plus, minus]);
      plus += Math.max(0, v.amount);
      minus += Math.min(0, v.amount);
    }
    assert.equal(plus + minus, p.value);
  }
  assert.deepEqual(spendingSeries(range.start, range.end, book).points, points);
});

test("chart stops at coverage and keeps only nonempty selected bands", () => {
  const rows = [
    purchase("12-04", 123, "Groceries"),
    purchase("12-07", 100, "Other"),
    purchase("12-07", -100, "Other"),
  ];
  const series = spendingSeries(
    range.start,
    range.end,
    { rows, imports: [{ ...file, end: "2026-12-10" }] },
    true,
  );
  assert.deepEqual(
    series.bands.map((b) => b.category),
    ["Groceries"],
  );
  assert.deepEqual(series.points.at(-1), { day: 9, value: 123 });
  assert.equal(
    spendingSeries(range.start, range.end, { rows: [], imports: [] }, true)
      .bands.length,
    0,
  );
});
