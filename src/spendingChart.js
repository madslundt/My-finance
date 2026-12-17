import { coverageFor } from "./insights.js";
import { addDays, calendarPeriod, daysBetween } from "./periods.js";

// Use the same sparse timeline for every band, including the flat day before
// each purchase. A refund may change the mix even when the total stays flat.
export function spendingSeries(start, end, book, split = false) {
  const changes = new Map();
  const totals = new Map();
  let through = "";
  for (const r of book.rows) {
    if (r.excluded || r.day < start || r.day > end) continue;
    if (!changes.has(r.day)) changes.set(r.day, new Map());
    const daily = changes.get(r.day);
    const category = split ? r.category : "";
    daily.set(category, (daily.get(category) ?? 0) + r.cents);
    totals.set(category, (totals.get(category) ?? 0) + r.cents);
    if (r.day > through) through = r.day;
  }
  for (const f of book.imports) {
    if (f.start <= end && f.end >= start && f.end > through)
      through = f.end > end ? end : f.end;
  }
  const stack = stackedSeries(totals, split);
  const balances = new Map();
  let balance = 0;
  const record = (day) => stack.record(day, balances, balance);
  if (!changes.has(start) && through) record(0);
  for (const day of [...changes.keys()].sort()) {
    const n = daysBetween(start, day);
    if (n > 0 && stack.points.at(-1).day < n - 1) record(n - 1);
    for (const [category, cents] of changes.get(day)) {
      balances.set(category, (balances.get(category) ?? 0) + cents);
      balance += cents;
    }
    record(n);
  }
  const last = through ? daysBetween(start, through) : -1;
  if (last >= 0 && stack.points.at(-1)?.day !== last) record(last);
  return stack.result();
}

function stackedSeries(totals, split) {
  const points = [];
  const bands = split
    ? [...totals]
        .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
        .map(([category]) => ({ category, values: [] }))
    : [];
  let min = 0,
    max = 0;
  function record(day, balances, balance, details) {
    let positive = 0,
      negative = 0;
    for (const band of bands) {
      const amount = balances.get(band.category) ?? 0;
      band.values.push({ day, amount, positive, negative });
      positive += Math.max(amount, 0);
      negative += Math.min(amount, 0);
    }
    min = Math.min(min, negative, balance);
    max = Math.max(max, positive, balance);
    points.push({ day, value: balance, ...details });
  }
  function result() {
    return {
      points,
      bands: bands.filter((b) => b.values.some((v) => v.amount !== 0)),
      min,
      max,
    };
  }

  return { record, result, points };
}

// Separate the two sides of zero to avoid drawing across other categories
// when a refund moves a cumulative balance from one side to the other.
export function areaPath(values, x, y) {
  function shape(positive) {
    if (!values.some((v) => (positive ? v.amount > 0 : v.amount < 0)))
      return "";
    const inner = (v) => (positive ? v.positive : v.negative);
    const outer = (v) =>
      inner(v) + (positive ? Math.max(v.amount, 0) : Math.min(v.amount, 0));
    const point = (v, value) => x(v.day).toFixed(3) + " " + y(value).toFixed(3);
    const edge = values.map((v) => point(v, outer(v)));
    for (let i = values.length - 1; i >= 0; i--)
      edge.push(point(values[i], inner(values[i])));
    return "M" + edge.join("L") + "Z";
  }
  return shape(true) + shape(false);
}

// Both ends of the selected range are inclusive, even for partial months.
function monthRanges(start, end) {
  const ranges = [];
  for (let i = 0; ; i++) {
    const month = calendarPeriod("month", start, i);
    const first = i ? month.start : start;
    const last = month.end < end ? month.end : end;
    ranges.push({
      start: first,
      end: last,
      partial: first !== month.start || last !== month.end,
    });
    if (last === end) return ranges;
  }
}

function previousMonths(book, report, months, covered) {
  const { previous_start: start, previous_end: end } = report;
  // A week shift or an equal-length custom period can cross month boundaries.
  // Match elapsed days in that case, keeping the exact dates for the tooltip.
  const byDays =
    book.comparison === "week" ||
    book.period?.kind === "week" ||
    (book.comparison === "previous" &&
      ["custom", "all"].includes(book.period?.kind));
  const offset = byDays ? daysBetween(report.start, start) : 0;
  const ranges = byDays
    ? months.map((m) => ({
        start: addDays(m.start, offset),
        end: addDays(m.end, offset),
        partial: true,
      }))
    : monthRanges(start, end);
  const last = ranges.slice(0, months.length).map((range, day) => ({
    ...range,
    day,
    value: covered(range.start, range.end) ? 0 : null,
  }));
  const buckets = new Map(
    last.map((m) => [(byDays ? months[m.day] : m).start.slice(0, 7), m]),
  );
  for (const row of book.rows) {
    if (row.excluded || row.day < start || row.day > end) continue;
    const date = byDays ? addDays(row.day, -offset) : row.day;
    const bucket = buckets.get(date.slice(0, 7));
    if (bucket?.value != null) bucket.value += row.cents;
  }
  return last.some((m) => m.value != null) ? last : [];
}

export function monthlySeries(book, report) {
  const { start, end, baseline } = report;
  const months = monthRanges(start, end);
  const covered = coverageFor(book.imports);
  const totals = new Map();
  const buckets = months.map(() => new Map());
  const byMonth = new Map(
    months.map((m, i) => [m.start.slice(0, 7), buckets[i]]),
  );
  for (const row of book.rows) {
    if (row.excluded || row.day < start || row.day > end) continue;
    const bucket = byMonth.get(row.day.slice(0, 7));
    bucket.set(row.category, (bucket.get(row.category) ?? 0) + row.cents);
    totals.set(row.category, (totals.get(row.category) ?? 0) + row.cents);
  }
  const stack = stackedSeries(totals, true);
  months.forEach((range, i) => {
    const bucket = buckets[i];
    const missing =
      !bucket.size &&
      !book.imports.some((f) => f.start <= range.end && f.end >= range.start);
    const total = [...bucket.values()].reduce((a, b) => a + b, 0);
    stack.record(i, bucket, missing ? null : total, {
      ...range,
      incomplete: !covered(range.start, range.end),
    });
  });
  let last = [];
  if (baseline?.series) {
    // Difference the rounded end points so the monthly reference adds up
    // to the exact period estimate, including a partial final month.
    let before = 0;
    last = months.map((month, day) => {
      const through = baseline.series[daysBetween(start, month.end)];
      const value = through - before;
      before = through;
      return { day, value };
    });
  } else if (!baseline && report.last != null) {
    last = previousMonths(book, report, months, covered);
  }
  return { ...stack.result(), last };
}

export function columnPath(values, x, y, count) {
  const half = Math.min(12, 34 / count);
  return values
    .map((v) => {
      if (!v.amount) return "";
      const base = v.amount > 0 ? v.positive : v.negative;
      const center = x(v.day);
      return `M${center - half} ${y(base)}V${y(base + v.amount)}H${center + half}V${y(base)}Z`;
    })
    .join("");
}
