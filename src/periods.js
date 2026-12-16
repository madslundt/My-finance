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
export function shift(period, direction) {
  const { kind, start, end } = period;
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
export function periodParams(period) {
  return {
    start: period.start,
    end: period.end,
    previous_start: shift(period, -1).start,
  };
}
export function wholePeriod(rows) {
  return {
    kind: "all",
    start: rows.at(-1)?.day ?? today(),
    end: rows[0]?.day ?? today(),
  };
}
export const previousLabel = {
  month: "Sidste måned",
  week: "Sidste uge",
  quarter: "Sidste kvartal",
  year: "Sidste år",
  custom: "Forrige periode",
  all: "Forrige periode",
};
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
      day: "numeric",
      month: "short",
      year: year ? "numeric" : undefined,
    });
  if (start === end) return show(start, true);
  return (
    show(start, start.slice(0, 4) !== end.slice(0, 4)) + " – " + show(end, true)
  );
}
