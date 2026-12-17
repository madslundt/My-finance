import { useState } from "react";
import { PeriodPicker } from "./PeriodPicker";
import { wholePeriod } from "./periods";
import { investmentData, cashFlows } from "./investmentData";
import { api, Dialog, shortDate, sum } from "./shared";

const kinds = {
  buy: "Køb",
  sell: "Salg",
  fee: "Gebyr",
  other: "Øvrige",
  deposit: "Indbetaling",
  withdrawal: "Hævning",
  dividend: "Udbytte",
  tax: "Udbytteskat",
  interest: "Renter",
};
const number = new Intl.NumberFormat("da-DK", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
function cash(cents, currency) {
  return number.format(cents / 100) + "\u00a0" + currency;
}

function accountLabels(rows, aliases = {}) {
  const labels = new Map(
    rows.map((r) => [r.depot, aliases[r.depot]?.trim() || r.account]),
  );
  const counts = new Map();
  for (const label of labels.values())
    counts.set(label, (counts.get(label) ?? 0) + 1);
  for (const [id, label] of labels)
    if (counts.get(label) > 1) labels.set(id, label + " · " + id.slice(0, 6));
  return labels;
}

function AliasFields({ rows, aliases, changes, setChanges, busy }) {
  const labels = accountLabels(rows);
  return (
    <div className="depotNames">
      {Array.from(labels, ([id, label]) => (
        <label key={id}>
          Alias for {label}
          <input
            disabled={busy}
            placeholder="Fx Aktiesparekonto"
            maxLength={60}
            value={changes[id] ?? aliases[id] ?? ""}
            onChange={(e) => setChanges({ ...changes, [id]: e.target.value })}
          />
        </label>
      ))}
      <small>Lad feltet stå tomt for at vise depotnummeret.</small>
    </div>
  );
}

function AliasDialog({ rows, aliases, refresh, close }) {
  const [changes, setChanges] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("investments/aliases", { aliases: changes }, "PATCH");
      await refresh();
      close();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog title="Rediger depotnavne" close={() => !busy && close()}>
      <form onSubmit={submit}>
        <AliasFields {...{ rows, aliases, changes, setChanges, busy }} />
        {error && <p role="alert">{error}</p>}
        <button
          className="dark block"
          disabled={busy || !Object.keys(changes).length}
        >
          {busy ? "Gemmer…" : "Gem depotnavne"}
        </button>
      </form>
    </Dialog>
  );
}

function Totals({ rows, trades = false }) {
  return Array.from(cashFlows(rows), ([currency, t]) => (
    <dl className="investmentTotals" key={currency}>
      {[
        ["Indbetalinger", t.deposit],
        ["Hævninger", t.withdrawal],
        ...(trades
          ? [
              ["Køb", t.buy],
              ["Salg", t.sell],
              ["Særskilte gebyrer", t.fee],
            ]
          : []),
        ["Udbytte", t.dividend],
        ["Udbytteskat", t.tax],
        ["Renter", t.interest],
        ["Nettoindtægt", t.dividend + t.tax + t.interest],
      ].map(([label, amount]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{cash(amount, currency)}</dd>
        </div>
      ))}
    </dl>
  ));
}

const precise = new Intl.NumberFormat("da-DK", { maximumFractionDigits: 10 });
function decimal(n, unit = "") {
  return n == null ? "—" : precise.format(n) + (unit ? "\u00a0" + unit : "");
}
function detailsFor(row) {
  const d = row.details;
  const values = [
    ["ISIN", d.isin],
    ["Handelsdag", d.trade_day],
    ["Valørdag", d.settlement_day],
    ["Makuleringsdato", d.cancelled_day],
    ["Antal", d.quantity],
    ["Kurs", d.price],
    [
      "Antal efter handel",
      ["buy", "sell"].includes(row.kind) ? d.shares : null,
    ],
    ["Indkøbsværdi", d.cost, d.cost_currency],
    ["Resultat", d.result, d.result_currency],
    ["Samlede afgifter", d.fees, d.fees_currency],
    ["Kurtage", d.commission, d.commission_currency],
    ["Vekslingskurs", d.exchange_rate],
    ["Saldo", d.balance, row.currency],
    ["Tekst", d.description],
  ];
  return values
    .filter(([, v]) => v != null)
    .map(([field, v, unit]) => (
      <div key={field}>
        <dt>{field}</dt>
        <dd>
          {[
            "ISIN",
            "Handelsdag",
            "Valørdag",
            "Makuleringsdato",
            "Tekst",
          ].includes(field)
            ? v
            : decimal(v, unit)}
        </dd>
      </div>
    ));
}

function Movements({ rows, labels, preview }) {
  const [limit, setLimit] = useState(60);
  return (
    <div className={preview ? "preview" : "movementList"}>
      {rows.slice(0, limit).map((r, i) => {
        const d = r.details;
        const summary = (
          <>
            <span>
              {r.kind === "other" || /^mak/i.test(d.type)
                ? d.type
                : kinds[r.kind]}
              {r.instrument && " · " + r.instrument}
              <small>
                {shortDate(r.day)} · {labels.get(r.depot)}
                {["buy", "sell"].includes(r.kind) &&
                  d.quantity &&
                  d.price &&
                  " · " + decimal(d.quantity) + " × " + decimal(d.price)}
              </small>
            </span>
            <b>{cash(r.cents, r.currency)}</b>
          </>
        );
        const fields = preview ? [] : detailsFor(r);
        return fields.length ? (
          <details key={r.id}>
            <summary>{summary}</summary>
            <dl>{fields}</dl>
          </details>
        ) : (
          <div key={r.id ?? i}>{summary}</div>
        );
      })}
      {rows.length > limit && (
        <button className="block" onClick={() => setLimit(limit + 60)}>
          Vis flere
        </button>
      )}
    </div>
  );
}

function PortfolioTotals({ value, gain }) {
  return (
    <dl className="investmentTotals portfolioTotals">
      <div>
        <dt>Værdi af værdipapirer</dt>
        <dd>{cash(value, "DKK")}</dd>
      </div>
      <div>
        <dt>Urealiseret afkast</dt>
        <dd>{cash(gain, "DKK")}</dd>
      </div>
    </dl>
  );
}

export function InvestmentPreview({
  preview,
  aliases,
  changes,
  setChanges,
  busy,
}) {
  const labels = accountLabels(preview.rows, { ...aliases, ...changes });
  return (
    <div className="investments">
      <p>
        {preview.source} ·{" "}
        {preview.snapshot
          ? "Beholdninger pr. " + shortDate(preview.start)
          : shortDate(preview.start) + " – " + shortDate(preview.end)}
      </p>
      <p>
        {preview.added} nye poster · {preview.skipped} sprunget over ·{" "}
        {preview.duplicates} dubletter
      </p>
      {preview.enriched > 0 && (
        <p>
          Fjord tilføjer detaljer til {preview.enriched} tidligere importerede
          poster uden at ændre beløbene.
        </p>
      )}
      {preview.added > 0 && (
        <>
          <AliasFields
            rows={preview.rows}
            {...{ aliases, changes, setChanges, busy }}
          />
          {preview.snapshot ? (
            <>
              <PortfolioTotals
                value={sum(preview.rows)}
                gain={preview.rows.reduce((n, r) => n + r.details.gain, 0)}
              />
              <small>
                Tjek depot og dato. Filen skal indeholde hele depotets
                beholdning på datoen.
              </small>
              <div className="preview">
                {preview.rows.map((r) => (
                  <div key={r.details.isin + "-" + r.details.market}>
                    <span>
                      {r.instrument}
                      <small>
                        {decimal(r.details.quantity)} stk. · {r.details.isin}
                      </small>
                    </span>
                    <b>{cash(r.cents, "DKK")}</b>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <>
              <Totals rows={preview.rows} trades />
              <small>
                Nettoindtægten er udbytte og renter efter bogført udbytteskat.
                Posterne påvirker ikke udgifterne.
              </small>
              <Movements rows={preview.rows} labels={labels} preview />
            </>
          )}
        </>
      )}
    </div>
  );
}

function Positions({ positions, value, labels }) {
  return (
    <div className="positions">
      {positions.map((r) => {
        const d = r.details;
        const weight = value > 0 ? (r.cents / value) * 100 : null;
        return (
          <div className="position" key={r.id}>
            <div>
              <b>{r.instrument}</b>
              <small>
                {labels.get(r.depot)} · {d.isin}
              </small>
            </div>
            <div>
              <small>Antal</small>
              {decimal(d.quantity)}
            </div>
            <div>
              <small>GAK</small>
              {decimal(d.average, d.price_currency)}
            </div>
            <div>
              <small>Seneste kurs</small>
              {decimal(d.price, d.price_currency)}
              <small>
                {d.today_pct != null && decimal(d.today_pct, "%") + " på dagen"}
              </small>
            </div>
            <div>
              <small>Værdi</small>
              <b>{cash(r.cents, "DKK")}</b>
              <small>
                {weight != null && number.format(weight) + " % af værdien"}
              </small>
            </div>
            <div>
              <small>Urealiseret afkast</small>
              {cash(d.gain, "DKK")}
              <small>{decimal(d.gain_pct, "%")}</small>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function History({ history, labels, show }) {
  const max = Math.max(1, ...history.map((s) => s.value));
  return (
    <section className="panel investments">
      <div className="section">
        <h2>Historiske beholdninger</h2>
      </div>
      <small>
        Vælg en dato for at se depotet. Ændringer i værdi kan også skyldes
        indbetalinger og handler.
      </small>
      {history.map((s) => (
        <button
          key={s.batch}
          className="plain historyRow"
          onClick={() => show(s)}
        >
          <span>
            {shortDate(s.day)}
            <small>{labels.get(s.depot)}</small>
          </span>
          <span className="valueTrack" aria-hidden="true">
            <span style={{ width: Math.max(0, (s.value / max) * 100) + "%" }} />
          </span>
          <b>{cash(s.value, "DKK")}</b>
        </button>
      ))}
    </section>
  );
}

function Activity({ rows, labels }) {
  const [filter, setFilter] = useState("");
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const visible = rows.filter(
    (r) =>
      (!filter || r.kind === filter) &&
      [r.instrument, r.details.isin, r.details.type, r.details.description]
        .join(" ")
        .toLowerCase()
        .includes(query),
  );
  return (
    <section className="panel investments">
      <div className="section">
        <h2>Posteringer ({visible.length})</h2>
        <div className="depotActions">
          <input
            aria-label="Søg i investeringer"
            placeholder="Søg i navn eller ISIN"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            aria-label="Transaktionstype"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="">Alle typer</option>
            {Object.entries(kinds).map(([key, title]) => (
              <option key={key} value={key}>
                {title}
              </option>
            ))}
          </select>
        </div>
      </div>
      {visible.length ? (
        <Movements rows={visible} labels={labels} />
      ) : (
        <p>Ingen posteringer matcher dine filtre.</p>
      )}
    </section>
  );
}

export function Investments({ rows, aliases, refresh, batch, clearBatch }) {
  const [editing, setEditing] = useState(false);
  const [depot, setDepot] = useState("");
  const [selection, setSelection] = useState(null);
  const [previous, setPrevious] = useState(null);
  const scope = batch ? rows.filter((r) => r.batch === batch) : rows;
  const [view, setView] = useState(
    batch
      ? scope[0]?.kind === "holding"
        ? "Beholdninger"
        : "Posteringer"
      : "Overblik",
  );
  const labels = accountLabels(scope, aliases);
  const account = labels.has(depot) ? depot : "";
  const chosen = account ? scope.filter((r) => r.depot === account) : scope;
  const period =
    selection?.kind === "all" || !selection ? wholePeriod(chosen) : selection;
  const data = investmentData(chosen, period);
  const { transactions, snapshots, positions, history } = data;
  function showSnapshot(s) {
    setPrevious({ depot, selection, view });
    setDepot(s.depot);
    setSelection({ kind: "custom", start: s.day, end: s.day });
    setView("Beholdninger");
    window.scrollTo(0, 0);
  }
  return (
    <>
      <div className="heading">
        <h1>Investeringer</h1>
        <PeriodPicker
          period={period}
          rows={chosen}
          change={(next) => {
            setPrevious(null);
            setSelection(next);
          }}
        />
      </div>
      <div className="investmentControls">
        <div className="investmentViews" role="group" aria-label="Visning">
          {["Overblik", "Beholdninger", "Posteringer"].map((v) => (
            <button
              key={v}
              onClick={() => setView(v)}
              aria-pressed={view === v}
            >
              {v}
            </button>
          ))}
        </div>
        <div className="depotActions">
          <select
            aria-label="Depot"
            value={account}
            onChange={(e) => {
              setPrevious(null);
              setDepot(e.target.value);
            }}
          >
            <option value="">Alle depoter ({labels.size})</option>
            {Array.from(labels, ([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
          <button className="plain more" onClick={() => setEditing(true)}>
            Rediger depotnavne
          </button>
        </div>
      </div>
      {previous && (
        <button
          className="plain more"
          onClick={() => {
            setDepot(previous.depot);
            setSelection(previous.selection);
            setView(previous.view);
            setPrevious(null);
          }}
        >
          Tilbage til historikken
        </button>
      )}
      {editing && (
        <AliasDialog
          {...{ rows, aliases, refresh }}
          close={() => setEditing(false)}
        />
      )}
      {batch && (
        <button className="plain more" onClick={clearBatch}>
          Vis alle investeringer
        </button>
      )}
      {view !== "Posteringer" && (
        <>
          <section className="panel investments">
            <div className="section">
              <h2>Beholdninger</h2>
              {positions.length > 0 && view === "Overblik" && (
                <button
                  className="plain more"
                  onClick={() => setView("Beholdninger")}
                >
                  Vis beholdninger
                </button>
              )}
            </div>
            {positions.length ? (
              <>
                <PortfolioTotals {...data} />
                <small>
                  Seneste aktietabel pr. depot til og med{" "}
                  {shortDate(period.end)}. Kontanter er ikke medregnet.
                </small>
                <div className="list">
                  {snapshots.map((s) => (
                    <div key={s.batch}>
                      <span>
                        {labels.get(s.depot)} · {shortDate(s.day)}
                      </span>
                      <b>{cash(s.value, "DKK")}</b>
                    </div>
                  ))}
                </div>
                {snapshots.length < (account ? 1 : labels.size) && (
                  <p>
                    Der mangler aktietabeller for nogle depoter. De indgår ikke
                    i værdien.
                  </p>
                )}
                {view === "Beholdninger" && (
                  <Positions {...data} labels={labels} />
                )}
              </>
            ) : (
              <p>
                Ingen aktietabel til og med {shortDate(period.end)}. Importér en
                aktietabel for at se værdien af dine værdipapirer.
              </p>
            )}
          </section>
        </>
      )}
      {view !== "Beholdninger" && (
        <>
          <section className="panel investments">
            <div className="section">
              <h2>Bevægelser i perioden</h2>
              {transactions.length > 0 && view === "Overblik" && (
                <button
                  className="plain more"
                  onClick={() => setView("Posteringer")}
                >
                  Vis posteringer
                </button>
              )}
            </div>
            {transactions.length ? (
              <>
                <Totals rows={transactions} trades={view === "Posteringer"} />
                <small>
                  Nettoindtægten er udbytte og renter efter bogført udbytteskat.
                  Køb og salg påvirker ikke husstandens udgifter.
                </small>
              </>
            ) : (
              <p>Ingen transaktioner i den valgte periode.</p>
            )}
          </section>
          {transactions.length > 0 && view === "Posteringer" && (
            <Activity rows={transactions} labels={labels} />
          )}
        </>
      )}
      {history.length > 0 && view !== "Posteringer" && !previous && !batch && (
        <History {...{ history, labels }} show={showSnapshot} />
      )}
    </>
  );
}
