export const savingsKinds = {
  "": "Ikke medregnet",
  cash: "Til opsparing",
  withdraw: "Fra opsparing",
  nordnet: "Til Nordnet",
  invest: "Til anden investering",
  divest: "Fra anden investering",
};

// Contributions use the signed booking amount. Trades and performance do not
// move money across the household's savings boundary.
export function savingsFlows({ savings, investments, investment_aliases }) {
  const { accounts, transfers, groups } = savings;
  const rows = [];
  for (const r of investments) {
    if (r.kind !== "deposit" && r.kind !== "withdrawal") continue;
    rows.push({
      day: r.day,
      cents: r.cents,
      currency: r.currency,
      type: "investment",
      title: "Nordnet · " + (investment_aliases[r.depot] || r.account),
    });
  }
  // Choose one source for Nordnet across the whole history. Matching on
  // amount or day would be unreliable around weekends and month boundaries.
  const nordnetDKK = rows.some((r) => r.currency === "DKK");
  for (const { sender, recipient, day, cents } of transfers) {
    const from = accounts[sender],
      to = accounts[recipient];
    if (from.selected === to.selected) continue;
    rows.push({
      day,
      cents: to.selected ? cents : -cents,
      currency: "DKK",
      type: "cash",
      title: from.name + " → " + to.name,
    });
  }
  for (const {
    account,
    sender,
    merchant,
    kind: defaultKind,
    rows: entries,
  } of Object.values(groups)) {
    for (const r of entries) {
      const kind = r.kind ?? defaultKind;
      if (!kind) continue;
      const type =
        kind === "cash" || kind === "withdraw" ? "cash" : "investment";
      const sign = kind === "withdraw" || kind === "divest" ? -1 : 1;
      const title = account + " · " + merchant;
      // Funding a brokerage from an existing reserve moves saved money.
      if (
        (kind === "invest" || kind === "nordnet") &&
        accounts[sender]?.selected
      )
        rows.push({
          day: r.day,
          cents: -r.cents,
          currency: "DKK",
          type: "cash",
          title,
        });
      if (kind === "nordnet" && nordnetDKK) continue;
      rows.push({
        day: r.day,
        cents: sign * r.cents,
        currency: "DKK",
        type,
        title,
      });
    }
  }
  rows.sort((a, b) => b.day.localeCompare(a.day));
  return { rows, nordnetDKK };
}

export function savingsYear(rows, year, currency) {
  const totals = () => ({
    cash: 0,
    investment: 0,
    net: 0,
    deposits: 0,
    withdrawals: 0,
  });
  const total = totals();
  const months = Array.from({ length: 12 }, (_, index) => ({
    ...totals(),
    month: year + "-" + String(index + 1).padStart(2, "0"),
    rows: [],
  }));
  for (const r of rows) {
    if (r.currency !== currency || r.day.slice(0, 4) !== year) continue;
    const month = months[Number(r.day.slice(5, 7)) - 1];
    month.rows.push(r);
    for (const group of [month, total]) {
      group[r.type] += r.cents;
      group.net += r.cents;
      if (r.cents > 0) group.deposits += r.cents;
      else group.withdrawals -= r.cents;
    }
  }
  return { months, total };
}
