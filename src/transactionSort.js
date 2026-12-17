export const columns = {
  merchant: "Beskrivelse",
  category: "Kategori",
  day: "Dato",
  cents: "Beløb",
};

const danish = new Intl.Collator("da-DK", {
  numeric: true,
  sensitivity: "base",
});

export function sortTransactions(rows, labels, { key, desc }) {
  const compare = {
    merchant: (a, b) => danish.compare(a.merchant, b.merchant),
    category: (a, b) => danish.compare(labels[a.category], labels[b.category]),
    day: (a, b) => a.day.localeCompare(b.day),
    // Debits are stored as positive øre but displayed as negative amounts.
    cents: (a, b) => b.cents - a.cents,
  }[key];
  return rows.toSorted((a, b) => (desc ? compare(b, a) : compare(a, b)));
}
