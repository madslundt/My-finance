// An empty field removes a limit. Zero is a valid no-spending goal.
export function parseGoal(text) {
  const value = text.trim();
  if (!value) return null;
  if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(value)) return NaN;
  const [whole, fraction = ""] = value.replaceAll(".", "").split(",");
  const cents = Number(whole + fraction.padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : NaN;
}

export function monthlyProgress(goals, report) {
  const hasData = report.has_activity ?? report.count > 0;
  return Object.entries(goals)
    .filter(
      ([key]) =>
        !report.category_filter || report.category_filter.includes(key),
    )
    .map(([key, limit]) => {
      const spent = hasData ? (report.categories[key]?.total ?? 0) : null;
      const remaining = hasData ? limit - spent : null;
      const fraction = spent > 0 ? (limit ? Math.min(1, spent / limit) : 1) : 0;
      return { key, limit, spent, remaining, fraction };
    })
    .sort((a, b) => a.remaining - b.remaining);
}
