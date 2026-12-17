// A snapshot describes the whole account. An absent security has left the
// account, so we must never carry individual securities across snapshots.
export function investmentData(rows, period) {
  const history = new Map();
  const current = new Map();
  const transactions = [];
  for (const row of rows) {
    if (row.day > period.end) continue;
    if (row.kind !== "holding") {
      if (row.day >= period.start) transactions.push(row);
      continue;
    }
    if (!history.has(row.batch)) {
      history.set(row.batch, {
        day: row.day,
        depot: row.depot,
        batch: row.batch,
        positions: [],
        value: 0,
        gain: 0,
      });
    }
    const snapshot = history.get(row.batch);
    snapshot.positions.push(row);
    snapshot.value += row.cents;
    snapshot.gain += row.details.gain;
    const previous = current.get(row.depot);
    if (!previous || previous.day < row.day) current.set(row.depot, snapshot);
  }
  const snapshots = [...current.values()];
  const positions = snapshots
    .flatMap((s) => s.positions)
    .sort((a, b) => b.cents - a.cents);
  return {
    transactions,
    positions,
    snapshots,
    history: [...history.values()]
      .filter((s) => s.day >= period.start)
      .sort((a, b) => b.day.localeCompare(a.day)),
    value: snapshots.reduce((n, s) => n + s.value, 0),
    gain: snapshots.reduce((n, s) => n + s.gain, 0),
  };
}

export function cashFlows(rows) {
  const totals = new Map();
  for (const { currency, kind, cents } of rows) {
    if (kind === "holding") continue;
    if (!totals.has(currency))
      totals.set(currency, {
        deposit: 0,
        withdrawal: 0,
        buy: 0,
        sell: 0,
        dividend: 0,
        tax: 0,
        interest: 0,
        fee: 0,
        other: 0,
      });
    totals.get(currency)[kind] += cents;
  }
  return totals;
}
