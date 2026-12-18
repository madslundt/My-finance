import {
  areaPath,
  spendingSeries,
  groupedSeries,
  chartGrouping,
  spendingScale,
  columnPath,
} from "./src/spendingChart.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { addDays, calendarPeriod, periodParams } from "./src/periods.js";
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
    1,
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

const monthlySeries = (book, report) => groupedSeries(book, report, "month");

test("monthly columns reset at the year boundary, clip partial months and keep net refunds", () => {
  const report = {
    start: "2025-12-30",
    end: "2026-03-15",
    baseline: { series: Array.from({ length: 76 }, (_, i) => (i + 1) * 101) },
  };
  const book = {
    rows: [
      { ...purchase("12-01", 8000, "Groceries"), day: "2025-12-29" },
      { ...purchase("12-01", 700, "Groceries"), day: "2025-12-31" },
      purchase("01-01", -340, "Groceries"),
      purchase("01-02", 550, "Transport"),
      { ...purchase("01-01", 150, "Groceries"), excluded: "Manual" },
      purchase("03-15", 900, "Groceries"),
      purchase("03-16", 4000, "Transport"),
    ],
    imports: [{ ...file, start: report.start }],
  };
  const { points, bands, min, max, last } = monthlySeries(book, report);
  assert.deepEqual(
    points.map((p) => p.value),
    [700, 210, 0, 900],
  );
  assert.deepEqual(
    points.map((p) => p.partial),
    [true, false, false, true],
  );
  assert.deepEqual(
    last.map((p) => p.value),
    [202, 3131, 2828, 1515],
  );
  assert.equal(min, -340);
  assert.equal(max, 900);
  for (const [i, point] of points.entries()) {
    assert.equal(
      bands.reduce((total, b) => total + b.values[i].amount, 0),
      point.value,
    );
  }
  const grocery = monthlySeries(
    { ...book, rows: book.rows.filter((r) => r.category === "Groceries") },
    report,
  );
  assert.deepEqual(
    grocery.points.map((p) => p.value),
    [700, -340, 0, 900],
  );
  assert.deepEqual(
    grocery.points.map((p) => p.value),
    bands[0].values.map((v) => v.amount),
  );
  assert.equal(
    columnPath(
      bands[0].values,
      (v) => v,
      (v) => v,
      4,
    ).match(/M/g).length,
    2,
  );
});

test("months distinguish missing data, partial imports and covered zero spending", () => {
  const imports = [
    { ...file, start: "2024-01-01", end: "2024-02-29" },
    { ...file, start: "2024-04-04", end: "2024-04-30" },
  ];
  const report = {
    start: "2024-01-01",
    end: "2024-04-30",
    baseline: { total: null },
  };
  const { points, last } = monthlySeries(
    { imports, rows: [{ ...purchase("02-01", 920), day: "2024-02-29" }] },
    report,
  );
  assert.deepEqual(
    points.map((p) => p.value),
    [0, 920, null, 0],
  );
  assert.deepEqual(
    points.map((p) => p.incomplete),
    [false, false, true, true],
  );
  assert.deepEqual(last, []);
});

test("monthly comparisons align by month across leap days and by date for a one-week shift", () => {
  const book = {
    rows: [
      { day: "2024-02-29", category: "Groceries", cents: 100 },
      { day: "2024-03-01", category: "Groceries", cents: 250 },
      purchase("02-21", 30),
      purchase("02-22", 70),
    ],
    imports: [{ ...file, start: "2024-01-01" }],
  };
  const report = {
    start: "2026-02-01",
    end: "2026-03-31",
    previous_start: "2024-02-01",
    previous_end: "2024-03-31",
    last: 350,
  };
  assert.deepEqual(
    monthlySeries({ ...book, comparison: "year" }, report).last.map(
      (p) => p.value,
    ),
    [100, 250],
  );
  const weekly = {
    ...report,
    previous_start: "2026-01-25",
    previous_end: "2026-03-24",
    last: 100,
  };
  assert.deepEqual(
    monthlySeries({ ...book, comparison: "week" }, weekly).last.map(
      (p) => p.value,
    ),
    [30, 70],
  );
});

test("weekly grouping includes exactly two calendar months, including variable lengths", () => {
  for (const [start, end] of [
    ["2024-01-01", "2024-02-29"],
    ["2026-07-01", "2026-08-31"],
    ["2026-11-17", "2027-01-16"],
    ["2026-12-31", "2027-02-28"],
  ]) {
    assert.equal(chartGrouping({ start, end: start }), "week");
    assert.equal(chartGrouping({ start, end }), "week");
    assert.equal(chartGrouping({ start, end: addDays(end, 1) }), "month");
  }
});

test("weeks start Monday and clip both edges, exact category spending and baseline reconcile", () => {
  const report = {
    start: "2026-12-01",
    end: "2026-12-17",
    baseline: { series: Array.from({ length: 17 }, (_, i) => (i + 1) * 107) },
  };
  const book = {
    imports: [file],
    rows: [
      purchase("11-30", 1500),
      purchase("12-01", 110, "Groceries"),
      purchase("12-06", 300, "Transport"),
      purchase("12-07", -240, "Groceries"),
      purchase("12-13", 300, "Transport"),
      purchase("12-14", -40, "Groceries"),
      purchase("12-17", 25, "Groceries"),
      { ...purchase("12-16", 700), excluded: "Manual" },
      purchase("12-18", 1234),
    ],
  };
  const { points, bands, last } = groupedSeries(book, report, "week");
  assert.deepEqual(
    points.map((p) => [p.start, p.end, p.partial, p.value]),
    [
      ["2026-12-01", "2026-12-06", true, 410],
      ["2026-12-07", "2026-12-13", false, 60],
      ["2026-12-14", "2026-12-17", true, -15],
    ],
  );
  assert.deepEqual(
    last.map((p) => p.value),
    [642, 749, 428],
  );
  const groceries = bands.find((b) => b.category === "Groceries");
  assert.deepEqual(
    groceries.values.map((v) => v.amount),
    [110, -240, -15],
  );
  const { y } = spendingScale(410);
  assert.equal(y(-15), 100);
  assert.equal(y(0), 100);
  assert.equal(spendingScale(0).y(-999), 100);
  assert.ok(y(410) >= 0 && y(410) < 100);
  const negatives = groceries.values.slice(1);
  assert.equal(
    columnPath(negatives, (x) => x, y, 3),
    "",
  );
  assert.equal(
    areaPath(negatives, (x) => x, y),
    "",
  );
});

test("weekly prior periods respect different month lengths and never count outside the comparison", () => {
  const book = {
    imports: [{ ...file, start: "2026-01-01" }],
    comparison: "previous",
    rows: [
      purchase("01-01", 50),
      purchase("01-31", 75),
      purchase("02-01", 100),
      purchase("02-28", 300),
      purchase("03-01", 500),
    ],
  };
  for (const [m, expected] of [
    ["02", 125],
    ["03", 400],
  ]) {
    const period = calendarPeriod("month", "2026-" + m + "-01");
    const report = {
      ...periodParams(period),
      previous_end: addDays(period.start, -1),
      last: expected,
    };
    const { last } = groupedSeries({ ...book, period }, report, "week");
    assert.equal(last[0].start, report.previous_start);
    assert.equal(last.at(-1).end, report.previous_end);
    assert.equal(
      last.reduce((n, p) => n + p.value, 0),
      expected,
    );
  }
});

test("weekly legend medians use net amounts per category, including clipped weeks and quiet weeks", () => {
  const book = {
    imports: [file],
    rows: [
      purchase("11-30", 90000, "Groceries"),
      purchase("12-01", 800, "Groceries"),
      purchase("12-02", -200, "Groceries"),
      purchase("12-07", 1100, "Groceries"),
      purchase("12-14", 4000, "Transport"),
      purchase("12-15", -125, "Groceries"),
      { ...purchase("12-15", 8000, "Groceries"), excluded: "Manual" },
    ],
  };
  const { bands, points } = groupedSeries(book, range, "week");
  assert.deepEqual(
    points.map((p) => p.value),
    [600, 1100, 3875],
  );
  assert.deepEqual(
    Object.fromEntries(bands.map((b) => [b.category, b.median])),
    { Groceries: 600, Transport: 0 },
  );
  assert.deepEqual(
    bands.find((b) => b.category === "Groceries").values.map((v) => v.amount),
    [600, 1100, -125],
  );
});

test("monthly legend median spans years, skips gaps and averages both middle amounts", () => {
  const imports = [
    { ...file, start: "2025-11-01", end: "2025-12-31" },
    { ...file, start: "2026-02-01" },
  ];
  const book = {
    imports,
    rows: [
      { day: "2025-11-10", cents: 1000, category: "Groceries" },
      { day: "2025-12-23", cents: -100, category: "Groceries" },
      purchase("03-21", 501, "Groceries"),
      purchase("04-01", 98765, "Groceries"),
    ],
  };
  const report = { start: "2025-11-01", end: "2026-03-31" };
  const { bands, points } = groupedSeries(book, report, "month");
  assert.deepEqual(
    points.map((p) => p.value),
    [1000, -100, null, 0, 501],
  );
  assert.equal(bands[0].median, 250.5);
  assert.equal(
    groupedSeries(book, { ...report, start: "2025-12-01" }, "month").bands[0]
      .median,
    0,
  );
});
