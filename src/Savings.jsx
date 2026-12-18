import { useState } from "react";
import { ChevronRight, SlidersHorizontal } from "lucide-react";
import { api, Dialog, monthName, shortDate } from "./shared";
import { savingsFlows, savingsYear, savingsKinds } from "./savingsData";
import { today } from "./periods";
import "./savings.css";

function Sources({ savings, nordnetDKK, close, refresh }) {
  const [changes, setChanges] = useState({});
  const [stop, setStop] = useState([]);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const accounts = Object.entries(savings.accounts);
  const groups = Object.entries(savings.groups);
  const matches = groups.filter(([, g]) =>
    (g.account + " " + g.merchant)
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  function change(key, value) {
    setChanges({ ...changes, [key]: value });
  }
  async function save() {
    setBusy(true);
    setError("");
    try {
      await api("savings", { changes, stop }, "PATCH");
      await refresh();
      close();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      title="Vælg overførsler"
      close={() => !busy && close()}
      variant="wide savingsDialog"
    >
      <fieldset className="expenseFields" disabled={busy}>
        {savings.rules.length > 0 && (
          <>
            <h3>Automatiske opsparingsregler</h3>
            <small>
              Reglerne gælder alle bankkonti. Stop en regel for at beholde
              tidligere valg og lade nye posteringer følge de øvrige regler.
            </small>
            {savings.rules.map(({ merchant, kind }) => (
              <div className="sourceRow" key={merchant}>
                <span>
                  {merchant}
                  <small>{savingsKinds[kind]}</small>
                </span>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={stop.includes(merchant)}
                    onChange={(e) =>
                      setStop(
                        e.target.checked
                          ? [...stop, merchant]
                          : stop.filter((m) => m !== merchant),
                      )
                    }
                  />
                  Stop regel
                </label>
              </div>
            ))}
          </>
        )}
        {accounts.length > 0 && (
          <>
            <h3>Opsparingskonti</h3>
            <small>
              Vælg de konti, I sparer op på. Fjord tæller indbetalinger minus
              hævninger mellem jeres egne konti. Flytninger mellem valgte konti
              tæller ikke.
            </small>
            <div className="savingsAccounts">
              {accounts.map(([key, a]) => (
                <label key={key} className="check">
                  <input
                    type="checkbox"
                    checked={
                      key in changes ? changes[key] === "account" : a.selected
                    }
                    onChange={(e) =>
                      change(key, e.target.checked ? "account" : "")
                    }
                  />
                  {a.name}
                </label>
              ))}
            </div>
          </>
        )}
        <h3>Udeladte bankposter</h3>
        <small>
          Vælg en fælles indstilling for udeladte poster med samme beskrivelse
          på samme konto. Individuelle valg og automatiske opsparingsregler har
          forrang.
        </small>
        <p>
          {nordnetDKK
            ? "Fjord bruger Nordnets indbetalinger og hævninger i DKK for hele perioden. Markér “Til Nordnet” på en opsparingskonto for også at trække beløbet fra opsparingen."
            : "Vælg “Til Nordnet” for at bruge bankens beløb, indtil I importerer indbetalinger eller hævninger i DKK fra Nordnet."}
        </p>
        {groups.length > 0 ? (
          <>
            <input
              type="search"
              aria-label="Søg i overførsler"
              placeholder="Søg i konto eller beskrivelse"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {matches.map(([key, g]) => (
              <label key={key} className="sourceRow">
                <span>
                  {g.merchant}
                  <small>
                    {g.account} · {g.rows.length}{" "}
                    {g.rows.length === 1 ? "post" : "poster"} · Senest{" "}
                    {shortDate(g.rows[0].day)}
                    {g.rows.some((r) => r.kind != null) &&
                      " · Individuelle valg"}
                  </small>
                </span>
                <select
                  value={changes[key] ?? g.kind}
                  onChange={(e) => change(key, e.target.value)}
                >
                  {Object.entries(savingsKinds).map(([v, label]) => (
                    <option key={v} value={v}>
                      {v ? label : "Intet fælles valg"}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            {!matches.length && <p>Ingen overførsler matcher søgningen.</p>}
          </>
        ) : (
          <p>
            Ingen udeladte bankposter endnu. Vælg “Udelad fra udgifter” på en
            bankpost under Posteringer.
          </p>
        )}
      </fieldset>
      <div className="expenseSave">
        {error && <p role="alert">{error}</p>}
        <button
          className="dark block"
          disabled={busy || (!Object.keys(changes).length && !stop.length)}
          onClick={save}
        >
          {busy ? "Gemmer…" : "Gem valg"}
        </button>
      </div>
    </Dialog>
  );
}

const labels = { cash: "Opsparing", investment: "Investering" };
function Chart({ months, total, show, amount }) {
  const values = months.flatMap((m) => [m.cash, m.investment]);
  const top = Math.max(0, ...values),
    bottom = Math.min(0, ...values);
  const span = top - bottom || 1;
  const baseline = (100 * -bottom) / span;
  return (
    <div className="savingsChart">
      <div className="savingsKey">
        {Object.entries(labels).map(([k, label]) => (
          <span key={k}>
            <i className={k} />
            {label} <b>{amount(total[k])}</b>
          </span>
        ))}
      </div>
      <div className="savingsBars">
        {months.map((m) => {
          const title =
            monthName(m.month) +
            " · " +
            (m.rows.length
              ? "Netto " + amount(m.net)
              : "Ingen registrerede overførsler");
          return (
            <button
              key={m.month}
              className="plain"
              title={title}
              aria-label={title}
              disabled={!m.rows.length}
              onClick={() => show(m)}
            >
              <span className="savingsPlot">
                <span className="zeroLine" style={{ bottom: baseline + "%" }} />
                {Object.keys(labels).map((k) => (
                  <span key={k} className="barSlot">
                    <i
                      className={k}
                      style={{
                        bottom:
                          baseline + (100 * Math.min(0, m[k])) / span + "%",
                        height: (100 * Math.abs(m[k])) / span + "%",
                      }}
                    />
                  </span>
                ))}
              </span>
              <span>{monthName(m.month).slice(0, 3)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Month({ month, amount, close }) {
  return (
    <Dialog
      title={monthName(month.month)}
      close={close}
      variant="savingsDialog"
    >
      <div className="savingsItem">
        <b>Netto</b>
        <h2>{amount(month.net)}</h2>
      </div>
      {month.rows.map((r, i) => (
        <div className="savingsItem" key={i}>
          <span>
            {r.title}
            <small>
              {shortDate(r.day)} · {labels[r.type]}
            </small>
          </span>
          <b>
            {r.cents > 0 ? "+" : ""}
            {amount(r.cents)}
          </b>
        </div>
      ))}
    </Dialog>
  );
}

export function Savings({ book, refresh, upload }) {
  const { rows, nordnetDKK } = savingsFlows(book);
  const [selectedCurrency, setCurrency] = useState("DKK");
  const [selectedYear, setYear] = useState("");
  const [dialog, setDialog] = useState(null);
  const currencies = [...new Set(rows.map((r) => r.currency))].sort();
  const currency = currencies.includes(selectedCurrency)
    ? selectedCurrency
    : (currencies[0] ?? "DKK");
  const years = [
    ...new Set(
      rows.filter((r) => r.currency === currency).map((r) => r.day.slice(0, 4)),
    ),
  ];
  const year = years.includes(selectedYear)
    ? selectedYear
    : (years[0] ?? today().slice(0, 4));
  const { months, total } = savingsYear(rows, year, currency);
  const formatter = new Intl.NumberFormat("da-DK", {
    maximumFractionDigits: 2,
  });
  const amount = (n) => formatter.format(n / 100);
  const unit = currency === "DKK" ? "kr." : currency;
  const cash = (n) => amount(n) + " " + unit;
  const accounts = Object.values(book.savings.accounts);
  const groups = Object.values(book.savings.groups);
  const hasSources = accounts.length + groups.length > 0;
  const hasCash =
    accounts.some((a) => a.selected) || rows.some((r) => r.type === "cash");
  const close = () => setDialog(null);
  return (
    <>
      <div className="heading savingsHeading">
        <h1>Opsparing</h1>
        <div>
          {currencies.length > 1 && (
            <select
              aria-label="Valuta"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
            >
              {currencies.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          )}
          {years.length > 0 && (
            <select
              aria-label="År"
              value={year}
              onChange={(e) => setYear(e.target.value)}
            >
              {years.map((y) => (
                <option key={y}>{y}</option>
              ))}
            </select>
          )}
          <button onClick={() => setDialog("sources")}>
            <SlidersHorizontal size={16} />
            Vælg overførsler
          </button>
        </div>
      </div>
      {rows.length ? (
        <>
          {hasSources && !hasCash && (
            <small className="savingsNote">
              I har endnu ikke valgt konti eller overførsler til opsparing. Brug
              “Vælg overførsler” for at få dem med.
            </small>
          )}
          <section className="panel savingsHero">
            <div className="savingsSummary">
              <span>Sparet op i {year} · netto</span>
              <strong className="big">{cash(total.net)}</strong>
              <div>
                <span>Indbetalinger</span>
                <b>{cash(total.deposits)}</b>
              </div>
              <div>
                <span>Hævninger</span>
                <b>{cash(-total.withdrawals || 0)}</b>
              </div>
            </div>
            <Chart
              months={months}
              total={total}
              show={setDialog}
              amount={cash}
            />
          </section>
          <section className="panel savingsTable">
            <div className="section">
              <h2>Pr. måned</h2>
              <small>Beløb i {currency} efter hævninger</small>
            </div>
            <div className="savingsRow">
              <span>Måned</span>
              <span>Opsparing</span>
              <span>Investering</span>
              <span>Netto</span>
            </div>
            {months
              .slice()
              .reverse()
              .map((m) => (
                <button
                  key={m.month}
                  className="plain savingsRow"
                  disabled={!m.rows.length}
                  onClick={() => setDialog(m)}
                >
                  <span>{monthName(m.month).split(" ")[0]}</span>
                  {["cash", "investment", "net"].map((k) => (
                    <span key={k}>{m.rows.length ? amount(m[k]) : "—"}</span>
                  ))}
                  {m.rows.length > 0 && <ChevronRight size={16} />}
                </button>
              ))}
            <div className="savingsRow savingsTotal">
              <span>I alt</span>
              <span>{amount(total.cash)}</span>
              <span>{amount(total.investment)}</span>
              <span>{amount(total.net)}</span>
            </div>
            <small>
              En streg betyder, at der ikke er registreret overførsler. Vælg en
              måned for at se posteringerne.
            </small>
          </section>
        </>
      ) : (
        <section className="panel savingsEmpty">
          <h2>Hvilke overførsler er opsparing?</h2>
          <p>
            {hasSources
              ? "Vælg jeres opsparingskonti eller udeladte bankposter. Fjord bruger jeres valg på både tidligere og nye overførsler."
              : "Importér et kontoudtog eller en transaktionsfil fra Nordnet. Markér overførsler til opsparing som “Udelad fra udgifter” under Posteringer, hvis Fjord ikke allerede har fundet dem."}
          </p>
          <button
            className="dark"
            onClick={() => (hasSources ? setDialog("sources") : upload())}
          >
            {hasSources ? "Vælg konti og poster" : "Importér fil"}
          </button>
        </section>
      )}
      <small className="savingsNote">
        Her ser I de valgte bankoverførsler og Nordnets indbetalinger og
        hævninger. Køb, salg og afkast tæller ikke med. Beløbene afhænger af de
        importerede poster.
      </small>
      {dialog === "sources" ? (
        <Sources {...{ nordnetDKK, refresh, close }} savings={book.savings} />
      ) : (
        dialog && <Month month={dialog} amount={cash} close={close} />
      )}
    </>
  );
}
