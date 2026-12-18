// Treat bank dates as whole days, independent of DST and device time zone.
const dayMs = 86400000;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
export const today = () =>
  new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Copenhagen",
    dateStyle: "short",
  }).format(new Date());
export const addDays = (day, n) => iso(Date.parse(day) + n * dayMs);
export const daysBetween = (a, b) => (Date.parse(b) - Date.parse(a)) / dayMs;
const months = { month: 1, quarter: 3, year: 12 };
export function calendarPeriod(kind, day = today(), offset = 0) {
  const date = new Date(day);
  if (kind === "week") {
    const start = addDays(day, offset * 7 - ((date.getUTCDay() + 6) % 7));
    return { kind, start, end: addDays(start, 6) };
  }
  const span = months[kind];
  const m = (Math.floor(date.getUTCMonth() / span) + offset) * span;
  return {
    kind,
    start: iso(Date.UTC(date.getUTCFullYear(), m, 1)),
    end: iso(Date.UTC(date.getUTCFullYear(), m + span, 0)),
  };
}
export function isoWeekNumber(day) {
  // ISO weeks belong to the year of their Thursday, even across New Year.
  const thursday = addDays(calendarPeriod("week", day).start, 3);
  const yearStart = thursday.slice(0, 4) + "-01-01";
  return 1 + Math.floor(daysBetween(yearStart, thursday) / 7);
}
// Clamp dates such as March 31 to the last day of the destination month.
function moveMonths(day, offset) {
  const date = new Date(day);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + offset;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return iso(Date.UTC(year, month, Math.min(date.getUTCDate(), last)));
}
export function lastMonths(span, day = today(), offset = 0) {
  const boundary = calendarPeriod("month", day, offset * span).start;
  return {
    kind: "rolling",
    span,
    start: moveMonths(boundary, -span),
    end: addDays(boundary, -1),
  };
}
export function shift(period, direction) {
  const { kind, start, end } = period;
  if (kind === "rolling")
    return lastMonths(period.span, addDays(end, 1), direction);
  if (kind === "custom" || kind === "all") {
    const delta = direction * (1 + daysBetween(start, end));
    return {
      kind: "custom",
      start: addDays(start, delta),
      end: addDays(end, delta),
    };
  }
  return calendarPeriod(kind, start, direction);
}
export const comparisons = {
  history: "Typisk forbrug",
  previous: "Forrige periode",
  week: "1 uge tidligere",
  month: "1 måned tidligere",
  quarter: "1 kvartal tidligere",
  year: "1 år tidligere",
};
export function periodParams(period, comparison = "previous") {
  const { start, end, kind } = period;
  if (comparison === "history") {
    const wholeMonths =
      start.endsWith("-01") &&
      end === calendarPeriod("month", end).end &&
      daysBetween(start, end) < 366;
    const baseline = kind === "all" ? "all" : wholeMonths ? "months" : "days";
    return { ...periodParams(period, "previous"), baseline };
  }
  if (comparison === "previous")
    return { start, end, previous_start: shift(period, -1).start };

  if (comparison === "week")
    return {
      start,
      end,
      previous_start: addDays(start, -7),
      previous_end: addDays(end, -7),
    };

  const offset = -months[comparison];
  const previous_start = moveMonths(start, offset);
  let previous_end = moveMonths(end, offset);
  // Keep weeks seven days long and whole months whole, even across leap years.
  if (kind === "week") previous_end = addDays(previous_start, 6);
  else if (start.endsWith("-01") && end === calendarPeriod("month", end).end)
    previous_end = calendarPeriod("month", end, offset).end;
  return { start, end, previous_start, previous_end };
}
export function wholePeriod(rows) {
  return {
    kind: "all",
    start: rows.at(-1)?.day ?? today(),
    end: rows[0]?.day ?? today(),
  };
}
const previousLabel = {
  month: "Sidste måned",
  week: "Sidste uge",
  quarter: "Sidste kvartal",
  year: "Sidste år",
};
export function comparisonLabel(period, comparison) {
  if (comparison !== "previous") return comparisons[comparison];
  if (period.kind === "rolling") return `Forrige ${period.span} måneder`;
  return previousLabel[period.kind] ?? comparisons.previous;
}
export function periodLabel({ kind, start, end }) {
  if (kind === "all") return "Alle datoer";
  if (kind === "year") return start.slice(0, 4);
  if (kind === "quarter")
    return (
      Math.ceil(Number(start.slice(5, 7)) / 3) +
      ". kvartal " +
      start.slice(0, 4)
    );
  if (kind === "month")
    return new Date(start).toLocaleDateString("da-DK", {
      timeZone: "UTC",
      month: "long",
      year: "numeric",
    });
  const show = (s, year) =>
    new Date(s).toLocaleDateString("da-DK", {
      timeZone: "UTC",
      day: kind === "rolling" ? undefined : "numeric",
      month: "short",
      year: year ? "numeric" : undefined,
    });
  if (start === end) return show(start, true);
  return (
    show(start, start.slice(0, 4) !== end.slice(0, 4)) + " – " + show(end, true)
  );
}
