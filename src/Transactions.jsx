import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { CategoryBadge } from "./Category";
import { More, money, shortDate, da, sum } from "./shared";
import { columns, sortTransactions } from "./transactionSort";
import { savingsKinds } from "./savingsData";

function Transaction({ row: r, book, recent, edit }) {
  const savings = r.savings?.override ?? r.savings?.default;
  return (
    <button
      className={"plain tr " + (r.excluded ? "excluded" : "")}
      onClick={() => edit(r)}
    >
      <span>
        <span className="name">
          {r.merchant.split(",")[0].trim()}
          {!recent && (
            <small>
              {r.account}
              {r.excluded
                ? " · Udeladt · " +
                  (savings ? savingsKinds[savings] : da(r.excluded))
                : ""}
            </small>
          )}
        </span>
      </span>
      <span>
        <CategoryBadge book={book} name={r.category} />
      </span>
      <span>{shortDate(r.day)}</span>
      <b className={r.cents < 0 ? "refund" : ""}>
        {r.cents < 0 ? "+" : "−"}
        {money(Math.abs(r.cents), !recent || r.cents % 100 !== 0)}
      </b>
    </button>
  );
}

function SortHeader({ sort, setSort }) {
  return (
    <>
      <div className="tr thead">
        {Object.entries(columns).map(([key, label]) => {
          const active = sort.key === key;
          const Icon = !active ? ArrowUpDown : sort.desc ? ArrowDown : ArrowUp;
          return (
            <button
              className={active ? "plain sorted" : "plain"}
              key={key}
              aria-label={
                active
                  ? label + (sort.desc ? ", faldende" : ", stigende")
                  : label
              }
              onClick={() => setSort({ key, desc: active && !sort.desc })}
            >
              {label} <Icon size={14} aria-hidden="true" />
            </button>
          );
        })}
      </div>
      <select
        className="mobileSort"
        aria-label="Sortér posteringer"
        value={sort.key + (sort.desc ? "-" : "+")}
        onChange={(e) =>
          setSort({
            key: e.target.value.slice(0, -1),
            desc: e.target.value.endsWith("-"),
          })
        }
      >
        {Object.entries(columns).map(([key, label]) => (
          <optgroup key={key} label={label}>
            <option value={key + "+"}>{label} ↑</option>
            <option value={key + "-"}>{label} ↓</option>
          </optgroup>
        ))}
      </select>
    </>
  );
}

function TransactionList({ rows, book, edit, sort, setSort, omitted }) {
  const [limit, setLimit] = useState(60);
  const [selected, setSelected] = useState(() => new Set());
  const ids = rows.filter((row) => selected.has(row.id)).map((row) => row.id);
  const all = rows.length > 0 && ids.length === rows.length;
  const clearSelection = () => setSelected(new Set());
  function toggle(id) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  }
  return (
    <>
      {ids.length > 0 ? (
        <div className="selectionBar">
          <b role="status">
            {ids.length} af {rows.length} valgt
          </b>
          <button className="plain" onClick={clearSelection}>
            Ryd valg
          </button>
          <button
            className="dark"
            onClick={() => edit({ ids, clearSelection })}
          >
            Rediger valgte
          </button>
        </div>
      ) : (
        <div className="section transactionTotals">
          <h2>
            {rows.length}{" "}
            {omitted
              ? rows.length === 1
                ? "udeladt postering"
                : "udeladte posteringer"
              : rows.length === 1
                ? "postering"
                : "posteringer"}
          </h2>
          {!omitted && (
            <b>{money(sum(rows.filter((r) => !r.excluded)), true)}</b>
          )}
        </div>
      )}
      <div className="transactionLine transactionHead">
        <label>
          <input
            type="checkbox"
            aria-label={`Vælg alle ${rows.length} posteringer`}
            title={`Vælg alle ${rows.length} posteringer`}
            disabled={!rows.length}
            checked={all}
            ref={(el) => {
              if (el) el.indeterminate = ids.length > 0 && !all;
            }}
            onChange={() =>
              all
                ? clearSelection()
                : setSelected(new Set(rows.map((r) => r.id)))
            }
          />
          <span>Vælg alle</span>
        </label>
        <SortHeader {...{ sort, setSort }} />
      </div>
      {rows.slice(0, limit).map((r) => (
        <div key={r.id} className="transactionLine">
          <label>
            <input
              type="checkbox"
              aria-label={`Vælg ${r.merchant}, ${shortDate(r.day)}`}
              checked={selected.has(r.id)}
              onChange={() => toggle(r.id)}
            />
          </label>
          <Transaction row={r} {...{ book, edit }} />
        </div>
      ))}
      {limit < rows.length && (
        <button className="block" onClick={() => setLimit(limit + 60)}>
          Vis flere
        </button>
      )}
    </>
  );
}

export function Transactions({
  omitted,
  book,
  rows,
  recent,
  more,
  edit,
  scope,
}) {
  const [sort, setSort] = useState({ key: "day", desc: true });
  const sorted = useMemo(
    () => (recent ? rows : sortTransactions(rows, book.labels, sort)),
    [rows, book.labels, sort, recent],
  );
  return (
    <section className="panel transactions">
      {recent ? (
        <>
          <div className="section">
            <h2>Seneste posteringer</h2>
            <More onClick={more} />
          </div>
          <div className="tr thead">
            {Object.values(columns).map((label) => (
              <span key={label}>{label}</span>
            ))}
          </div>
          {rows.slice(0, 5).map((row) => (
            <Transaction key={row.id} {...{ row, book, edit, recent }} />
          ))}
        </>
      ) : (
        <TransactionList
          key={scope}
          rows={sorted}
          {...{ book, edit, sort, setSort, omitted }}
        />
      )}
      {!rows.length && <p>Ingen posteringer matcher dine filtre.</p>}
    </section>
  );
}
