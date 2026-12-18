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

// Keep signed balances for totals and tooltips. Only positive spending
// occupies an area above the zero line.
export function areaPath(values, x, y) {
  if (!values.some((v) => v.amount > 0)) return "";
  const point = (v, value) => x(v.day).toFixed(3) + " " + y(value).toFixed(3);
  const edge = values.map((v) => point(v, v.positive + Math.max(v.amount, 0)));
  for (let i = values.length - 1; i >= 0; i--)
    edge.push(point(values[i], values[i].positive));
  return "M" + edge.join("L") + "Z";
}

export function spendingScale(max) {
  const extent = Math.max(100, max);
  const step = 10 ** Math.floor(Math.log10(extent / 5));
  const unit = [1, 2, 2.5, 5, 10].find((n) => n * step >= extent / 8) * step;
  const top = Math.ceil(extent / unit);
  return {
    top,
    unit,
    y: (value) => 100 * (1 - Math.max(0, value) / (top * unit)),
  };
}

// The inclusive window ends the day before the corresponding date two
// months later, or at the end of that month if the date doesn't exist.
export function chartGrouping({ start, end }) {
  const target = calendarPeriod("month", start, 2);
  const boundary = addDays(target.start, Number(start.slice(-2)) - 2);
  return end <= (boundary < target.end ? boundary : target.end)
    ? "week"
    : "month";
}

function groupRanges(start, end, kind) {
  const ranges = [];
  for (let i = 0; ; i++) {
    const period = calendarPeriod(kind, start, i);
    const first = i ? period.start : start;
    const last = period.end < end ? period.end : end;
    ranges.push({
      start: first,
      end: last,
      partial: first !== period.start || last !== period.end,
    });
    if (last === end) return ranges;
  }
}

// When a reference has different weekdays, align it by elapsed days.
// Keep a longer or shorter final month inside the report's exact boundaries.
function alignedRanges(groups, start, end) {
  const offset = daysBetween(groups[0].start, start);
  const ranges = [];
  for (const [i, group] of groups.entries()) {
    const first = addDays(group.start, offset);
    if (first > end) break;
    const through = addDays(group.end, offset);
    ranges.push({
      start: first,
      end: i === groups.length - 1 || through > end ? end : through,
      partial: true,
    });
  }
  return ranges;
}

// Ranges are sorted, non-overlapping and contiguous. A binary search works
// for full months, clipped weeks and shifted reference windows alike.
function groupIndex(ranges, day) {
  let low = 0,
    high = ranges.length - 1;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (ranges[mid].end < day) low = mid + 1;
    else high = mid;
  }
  return low;
}

function previousGroups(book, report, groups, covered, kind) {
  const { previous_start: start, previous_end: end } = report;
  const byDays =
    kind === "week" ||
    book.comparison === "week" ||
    (book.comparison === "previous" &&
      ["custom", "all"].includes(book.period?.kind));
  const ranges = byDays
    ? alignedRanges(groups, start, end)
    : groupRanges(start, end, "month");
  const last = ranges.slice(0, groups.length).map((range, day) => ({
    ...range,
    day,
    value: covered(range.start, range.end) ? 0 : null,
  }));
  for (const row of book.rows) {
    if (row.excluded || row.day < start || row.day > end) continue;
    const bucket = last[groupIndex(ranges, row.day)];
    if (bucket?.value != null) bucket.value += row.cents;
  }
  return last.some((m) => m.value != null) ? last : [];
}

// Use exactly the groups shown, including clipped dates and zero-spend
// groups. A gap without data contributes no observation.
function categoryMedian(values, points) {
  const amounts = values
    .filter((_, i) => points[i].value != null)
    .map((v) => v.amount)
    .sort((a, b) => a - b);
  if (!amounts.length) return null;
  const middle = Math.floor(amounts.length / 2);
  return amounts.length % 2
    ? amounts[middle]
    : (amounts[middle - 1] + amounts[middle]) / 2;
}

export function groupedSeries(book, report, kind) {
  const { start, end, baseline } = report;
  const groups = groupRanges(start, end, kind);
  const covered = coverageFor(book.imports);
  const totals = new Map();
  const buckets = groups.map(() => new Map());
  for (const row of book.rows) {
    if (row.excluded || row.day < start || row.day > end) continue;
    const bucket = buckets[groupIndex(groups, row.day)];
    bucket.set(row.category, (bucket.get(row.category) ?? 0) + row.cents);
    totals.set(row.category, (totals.get(row.category) ?? 0) + row.cents);
  }
  const stack = stackedSeries(totals, true);
  groups.forEach((range, i) => {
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
    // Difference the rounded end points so the grouped reference adds up
    // to the exact period estimate, including a partial final group.
    let before = 0;
    last = groups.map((group, day) => {
      const through = baseline.series[daysBetween(start, group.end)];
      const value = through - before;
      before = through;
      return { day, value };
    });
  } else if (!baseline && report.last != null) {
    last = previousGroups(book, report, groups, covered, kind);
  }
  const result = stack.result();
  for (const band of result.bands) {
    band.median = categoryMedian(band.values, result.points);
  }
  return { ...result, last };
}

export function columnPath(values, x, y, count) {
  const half = Math.min(12, 34 / count);
  return values
    .map((v) => {
      if (v.amount <= 0) return "";
      const base = v.positive;
      const center = x(v.day);
      return `M${center - half} ${y(base)}V${y(base + v.amount)}H${center + half}V${y(base)}Z`;
    })
    .join("");
}
