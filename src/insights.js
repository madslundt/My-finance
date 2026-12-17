import { addDays, daysBetween, periodParams, today } from "./periods.js";

// Keep the whole calendar selection for navigation, but use elapsed days in
// both reports, including when a different comparison has been selected.
export function reportParams(period, comparison, now = today()) {
  const params = periodParams(period, comparison);
  if (
    !["week", "month", "quarter", "year"].includes(period.kind) ||
    now < period.start ||
    now > period.end
  )
    return params;
  const limit = params.previous_end ?? addDays(period.start, -1);
  const through = addDays(
    params.previous_start,
    daysBetween(period.start, now),
  );
  return {
    ...params,
    end: now,
    previous_end: through < limit ? through : limit,
  };
}

function covers(files, start, end) {
  let next = start;
  for (const file of files) {
    if (file.start > next) break;
    if (file.end >= end) return true;
    if (file.end >= next) next = addDays(file.end, 1);
  }
  return false;
}

export function coverageFor(imports) {
  const sources = new Map();
  // Match ledger.FILE_SOURCES when a bank feed continues a file import.
  const fileSources = {
    "Danske Bank": "CSV",
    "Bank Norwegian · API": "Bank Norwegian",
  };
  for (const file of imports) {
    const key = JSON.stringify([
      fileSources[file.source] ?? file.source,
      file.account.toLocaleLowerCase("da-DK"),
    ]);
    if (!sources.has(key)) sources.set(key, []);
    sources.get(key).push(file);
  }
  const groups = [...sources.values()];
  for (const files of groups)
    files.sort((a, b) => a.start.localeCompare(b.start));
  return (start, end) =>
    groups.length > 0 && groups.every((files) => covers(files, start, end));
}

export function completeCoverage(imports, report) {
  const covered = coverageFor(imports);
  return (
    covered(report.start, report.end) &&
    covered(report.previous_start, report.previous_end)
  );
}

const flexible = new Set([
  "Dining & takeaway",
  "Shopping",
  "Leisure",
  "Groceries",
  "Subscriptions",
]);

function savingsExample(shop) {
  const { current, total } = shop;
  const category = current[0]?.category;
  // A return or a mix of categories makes the cost of one purchase ambiguous.
  if (
    !flexible.has(category) ||
    current.some((r) => r.cents <= 0 || r.category !== category)
  )
    return null;
  if (category === "Subscriptions") {
    const latest = current.reduce((a, b) => (a.day >= b.day ? a : b));
    return { shop, category, baseline: latest.cents, alternative: 0 };
  }
  if (new Set(current.map((r) => r.day)).size < 2) return null;
  const baseline = Math.round(total / current.length);
  // Choose the closest smaller basket, not an unusually small outlier.
  const alternative =
    category === "Groceries"
      ? current.reduce(
          (best, r) => (r.cents < baseline ? Math.max(best, r.cents) : best),
          0,
        )
      : 0;
  if (category === "Groceries" && !alternative) return null;
  return { shop, category, baseline, alternative };
}

// The same purchase may inform several target months. Keep one evidence row
// and sum its weights across the months, including any partial final month.
function historicalWeights(baseline) {
  const weights = new Map();
  for (const { samples } of baseline.segments) {
    for (const { start, end, weight } of samples) {
      const days = daysBetween(start, end);
      for (let i = 0; i <= days; i++) {
        const day = addDays(start, i);
        weights.set(day, (weights.get(day) ?? 0) + weight);
      }
    }
  }
  return weights;
}

export function spendingInsights({ rows, imports, report }) {
  const { baseline } = report;
  const weights = baseline && historicalWeights(baseline);
  const complete = baseline
    ? baseline.complete
    : completeCoverage(imports, report);
  const reference = baseline ? baseline.total : report.last;
  const comparable =
    complete && reference !== null && (report.has_activity ?? report.count > 0);
  const shops = new Map();
  for (const row of rows) {
    if (row.excluded) continue;
    const current = row.day >= report.start && row.day <= report.end;
    const weight = weights
      ? weights.get(row.day)
      : Number(
          row.day >= report.previous_start && row.day <= report.previous_end,
        );
    if (!current && !weight) continue;
    const name = row.merchant.trim().replace(/\s+/g, " ");
    if (!name) continue;
    const key = name.toLocaleLowerCase("da-DK");
    if (!shops.has(key))
      shops.set(key, { name, current: [], previous: [], total: 0, last: 0 });
    const shop = shops.get(key);
    // Custom comparisons can overlap. Count shared rows in both periods.
    if (current) {
      shop.current.push(row);
      shop.total += row.cents;
    }
    if (weight) {
      shop.previous.push(row);
      shop.last += row.cents * weight;
    }
  }

  const direction = comparable ? Math.sign(report.total - reference) : 0;
  let focus = null,
    example = null;
  let best = 0;
  for (const shop of shops.values()) {
    shop.last = Math.round(shop.last);
    const score = direction ? direction * (shop.total - shop.last) : shop.total;
    if (score > best) {
      focus = shop;
      best = score;
    }
    const candidate = savingsExample(shop);
    if (
      candidate &&
      (!example ||
        candidate.baseline - candidate.alternative >
          example.baseline - example.alternative)
    )
      example = candidate;
  }
  // Prefer a concrete action related to the increase we just explained.
  if (direction > 0 && focus) example = savingsExample(focus) ?? example;
  return {
    complete,
    comparable,
    reference,
    weights,
    focus,
    direction,
    example,
  };
}

export function costInCents(value) {
  if (!/^\d{1,9}([,.]\d{1,2})?$/.test(value.trim())) return null;
  const [whole, fraction = ""] = value.trim().split(/[,.]/);
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}
