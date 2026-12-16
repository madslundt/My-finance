import { daysBetween, addDays, previousLabel } from "./periods";
import { useState } from "react";
import { Info, Sparkles, ArrowDown, ArrowUp } from "lucide-react";
import { money, More, monthName, shortDate, Dialog } from "./shared";
import { CategoryIcon, categoryStyle, otherGroup } from "./Category";

function series(start, end, book) {
  // Keep the line flat between purchases without allocating a row per day.
  const changes = new Map();
  let through = "";
  for (const r of book.rows) {
    if (r.excluded || r.day < start || r.day > end) continue;
    changes.set(r.day, (changes.get(r.day) ?? 0) + r.cents);
    if (r.day > through) through = r.day;
  }
  for (const f of book.imports) {
    if (f.start <= end && f.end >= start && f.end > through)
      through = f.end > end ? end : f.end;
  }
  const points = [];
  if (!changes.has(start) && through) points.push({ day: 0, value: 0 });
  let balance = 0;
  for (const day of [...changes.keys()].sort()) {
    const n = daysBetween(start, day);
    if (n > 0 && (!points.length || points.at(-1).day < n - 1))
      points.push({ day: n - 1, value: balance });
    balance += changes.get(day);
    points.push({ day: n, value: balance });
  }
  const last = through ? daysBetween(start, through) : -1;
  if (last >= 0 && points.at(-1)?.day !== last)
    points.push({ day: last, value: balance });
  return points;
}

function partiallyCovered({ start, end }, imports) {
  const sources = new Map();
  for (const f of imports) {
    const key = JSON.stringify([f.source, f.account]);
    if (!sources.has(key)) sources.set(key, []);
    sources.get(key).push(f);
  }
  for (const files of sources.values()) {
    let next = start;
    for (const file of files.sort((a, b) => a.start.localeCompare(b.start))) {
      if (file.start > next) break;
      if (file.end >= next) next = addDays(file.end, 1);
    }
    if (next <= end) return true;
  }
  return false;
}

function labelsFor(period, days) {
  const { start, kind } = period;
  if (kind === "year")
    return Array.from({ length: 12 }, (_, i) => {
      const date =
        start.slice(0, 4) + "-" + String(i + 1).padStart(2, "0") + "-01";
      return {
        day: daysBetween(start, date),
        label: new Date(date).toLocaleDateString("da-DK", {
          month: "short",
          timeZone: "UTC",
        }),
      };
    });
  const ticks = [];
  const month = kind === "month";
  const step = month ? 2 : Math.ceil(days / 10);
  for (let n = 0; n < days; n += step) {
    if (days > 8 && n > days - 1 - step * 0.48) break;
    const date = addDays(start, n);
    const d = new Date(date);
    const label =
      days > 720
        ? date.slice(0, 7)
        : d.toLocaleDateString("da-DK", {
            day: "numeric",
            month: "short",
            timeZone: "UTC",
          });
    ticks.push({
      day: n,
      label:
        days <= 35 ? (
          <>
            {d.getUTCDate()}.
            <span className="mon">
              {" "}
              {d.toLocaleDateString("da-DK", {
                month: "short",
                timeZone: "UTC",
              })}
            </span>
          </>
        ) : (
          label
        ),
    });
  }
  return ticks;
}
function Chart({ period, book, report }) {
  const [hover, setHover] = useState(null);
  const current = series(period.start, period.end, book);
  const last =
    report.last === null
      ? []
      : series(report.previous_start, report.previous_end, book);
  const days = daysBetween(period.start, period.end) + 1;
  const width = Math.max(days - 1, last.at(-1)?.day ?? 0, 1);
  const values = [...current, ...last].map((p) => p.value);
  const min = Math.min(0, ...values),
    max = Math.max(0, ...values);
  const extent = Math.max(100, max - min);
  const step = 10 ** Math.floor(Math.log10(extent / 5));
  const unit = [1, 2, 2.5, 5, 10].find((n) => n * step >= extent / 8) * step;
  const top = Math.ceil((max || (!min ? 100 : 0)) / unit),
    bottom = Math.floor(min / unit);
  const x = (d) => (d * 100) / width,
    y = (v) => (100 * (top - v / unit)) / (top - bottom);
  const line = (a) =>
    a.map((v, i) => (i ? "L" : "M") + x(v.day) + " " + y(v.value)).join(" ");
  function valueAt(points) {
    if (!points.length || hover > points.at(-1).day) return null;
    return points.findLast((p) => p.day <= hover)?.value ?? 0;
  }
  return (
    <div className="chart">
      <div className="key">
        <span>Valgt periode i alt</span>
        {last.length > 0 && <span>{previousLabel[period.kind]} i alt</span>}
      </div>
      <div
        className="plot"
        onPointerLeave={() => setHover(null)}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          setHover(
            Math.min(
              width,
              Math.max(
                0,
                Math.round(((e.clientX - box.left) / box.width) * width),
              ),
            ),
          );
        }}
      >
        {Array.from({ length: top - bottom + 1 }, (_, i) => (
          <div
            className="gridline"
            key={i}
            style={{ top: y((top - i) * unit) + "%" }}
          >
            <span>{money((top - i) * unit)}</span>
          </div>
        ))}
        {labelsFor(period, days).map(({ day, label }, i) => (
          <span
            className={
              "xlabel " +
              (i % 2 && days > 5 ? "minor " : "") +
              (day === 0 ? "first" : day === width ? "final" : "")
            }
            key={day}
            style={{ left: x(day) + "%" }}
          >
            {label}
          </span>
        ))}
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          role="img"
          aria-label="Samlede udgifter dag for dag i kroner"
        >
          <defs>
            <linearGradient id="wash" x1="0" x2="0" y1="0" y2="1">
              <stop stopColor="#629dff" stopOpacity=".5" />
              <stop offset="100%" stopColor="#95bdff" stopOpacity=".06" />
            </linearGradient>
          </defs>
          {current.length > 0 && (
            <path
              d={
                line(current) +
                " L" +
                x(current.at(-1).day) +
                " " +
                y(0) +
                " L0 " +
                y(0) +
                "Z"
              }
              fill="url(#wash)"
            />
          )}
          <path
            d={line(last)}
            vectorEffect="non-scaling-stroke"
            fill="none"
            stroke="#969eae"
            strokeWidth="1.8"
            strokeDasharray="5 5"
            strokeLinecap="round"
          />
          <path
            d={line(current)}
            vectorEffect="non-scaling-stroke"
            fill="none"
            stroke="#135cef"
            strokeWidth="3"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </svg>
        {current.length > 0 && (
          <i
            className="end"
            style={{
              left: x(current.at(-1).day) + "%",
              top: y(current.at(-1).value) + "%",
            }}
          />
        )}
        {hover !== null && (
          <div className="cursor" style={{ left: x(hover) + "%" }}>
            <div className={"tooltip " + (hover >= days / 2 ? "flip" : "")}>
              {hover < days && (
                <div>
                  {shortDate(addDays(period.start, hover))} ·{" "}
                  {money(valueAt(current))}
                </div>
              )}
              {last.length > 0 &&
                hover <=
                  daysBetween(report.previous_start, report.previous_end) && (
                  <div>
                    {shortDate(addDays(report.previous_start, hover))} ·{" "}
                    {money(valueAt(last))}
                  </div>
                )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Ring({ groups, total, count }) {
  let offset = 0;
  const pos = groups.reduce(
    (s, g) => s + Math.max(0, g.positive ?? g.total),
    0,
  );
  return (
    <div className="ring">
      <svg viewBox="0 0 120 120" aria-hidden="true">
        {groups.map((g) => {
          const share = pos
            ? (Math.max(0, g.positive ?? g.total) / pos) * 100
            : 0;
          const part = (
            <circle
              key={g.more ? "group" : "cat:" + g.name}
              cx="60"
              cy="60"
              r="49"
              fill="none"
              pathLength="100"
              stroke={g.appearance.color}
              strokeWidth="20"
              strokeDasharray={
                Math.max(
                  0,
                  share - (share === 100 ? 0 : Math.min(0.44, share * 0.25)),
                ) + " 100"
              }
              strokeDashoffset={-offset}
              transform="rotate(-90 60 60)"
            />
          );
          offset += share;
          return part;
        })}
      </svg>
      <div>
        <strong>{money(total)}</strong>
        <small>
          {count} {count === 1 ? "kategori" : "kategorier"}
        </small>
      </div>
    </div>
  );
}

function idea(groups, labels) {
  const flexible =
    groups.find(
      (g) =>
        ["Dining & takeaway", "Groceries"].includes(g.name) && g.total > 1000,
    ) ??
    groups.find(
      (g) =>
        ["Shopping", "Leisure", "Subscriptions"].includes(g.name) &&
        g.total > 1000,
    );
  if (!flexible)
    return "Gennemgå de største udgifter, og vælg, hvilke I vil ændre næste måned.";
  const rate = flexible.name === "Groceries" ? 5 : 10;
  return (
    "Hvis I bruger " +
    rate +
    " % mindre på " +
    labels[flexible.name].toLowerCase() +
    ", kan I spare " +
    money(Math.round((flexible.total * rate) / 100), true) +
    " ud af periodens " +
    money(flexible.total, true)
  );
}

export function Overview({
  book,
  period,
  report,
  openCategory,
  ask,
  children,
}) {
  const [detail, setDetail] = useState("");
  const groups = Object.entries(report.categories).map(([name, data]) => ({
    name,
    ...data,
    appearance: categoryStyle(book, name),
  }));
  const active = groups.filter((g) => g.total !== 0);
  const shown =
    active.length <= 6
      ? active
      : [
          ...active.slice(0, 5),
          {
            name: "Øvrige kategorier",
            total: active.slice(5).reduce((s, c) => s + c.total, 0),
            appearance: otherGroup,
            more: true,
            positive: active
              .slice(5)
              .reduce((s, c) => s + Math.max(0, c.total), 0),
          },
        ];
  const diff = report.last === null ? null : report.total - report.last;
  const Delta = diff < 0 ? ArrowDown : ArrowUp;
  const suggestion = idea(active, book.labels);
  const partial = partiallyCovered(period, book.imports);
  const prior = previousLabel[period.kind];
  const year = period.end.slice(0, 4);
  const selectedDates = shortDate(period.start) + " – " + shortDate(period.end);
  const previousDates =
    shortDate(report.previous_start) + " – " + shortDate(report.previous_end);
  return (
    <>
      <div className="panel hero">
        <div className="summary">
          <div className="label">
            Udgifter i alt
            <button
              className="plain"
              aria-label="Om datagrundlaget"
              onClick={() => setDetail("coverage")}
            >
              <Info size={16} />
              {partial ? "Ufuldstændige data" : "Datagrundlag"}
            </button>
          </div>
          <strong className="big" title={money(report.total, true)}>
            {money(report.total)}
          </strong>
          <div className="delta">
            {!report.count ? (
              "Ingen udgifter i perioden"
            ) : diff === null ? (
              "Ingen data fra " + prior.toLowerCase()
            ) : diff === 0 ? (
              "Som " + prior.toLowerCase()
            ) : (
              <>
                <b className={diff > 0 ? "up" : ""}>
                  <Delta size={19} />
                  {report.last > 0
                    ? Math.abs((diff / report.last) * 100).toLocaleString(
                        "da-DK",
                        { maximumFractionDigits: 1 },
                      ) + "% "
                    : ""}
                  ({diff > 0 ? "+" : "−"}
                  {money(Math.abs(diff))})
                </b>{" "}
                ift. {prior.toLowerCase()}
              </>
            )}
          </div>
          <div className="comparisons">
            {[
              [prior, report.last],
              ["Gns. pr. måned i " + year, report.average],
              ["Median pr. måned i " + year, report.median],
            ].map(([label, v]) => (
              <button
                key={label}
                className="plain"
                onClick={() => setDetail("coverage")}
              >
                <span>{label}</span>
                <b title={money(v, true)}>{money(v)}</b>
              </button>
            ))}
          </div>
        </div>
        <Chart key={period.start + period.end} {...{ period, book, report }} />
      </div>
      <div className="pair">
        <section className="panel bycat">
          <div className="section">
            <h2>Udgifter pr. kategori</h2>
            <More onClick={() => setDetail("categories")} />
          </div>
          <div className="breakdown">
            {!active.length && (
              <p className="emptyRange">
                Ingen nettoudgifter i den valgte periode.
              </p>
            )}
            {active.length > 0 && (
              <Ring groups={shown} count={active.length} total={report.total} />
            )}
            <div className="legend">
              {shown.map((g) => (
                <button
                  className="plain"
                  key={g.more ? "group" : "cat:" + g.name}
                  onClick={() =>
                    g.more ? setDetail("categories") : openCategory(g.name)
                  }
                >
                  <CategoryIcon appearance={g.appearance} />
                  <span>{g.more ? g.name : book.labels[g.name]}</span>
                  <b>{money(g.total)}</b>
                </button>
              ))}
            </div>
          </div>
        </section>
        <section className="panel idea">
          <h2>Spareforslag</h2>
          <p>
            {report.count
              ? suggestion
              : "Vælg en periode med udgifter for at se et spareforslag."}
          </p>
          <button
            disabled={!report.count}
            onClick={() =>
              ask(
                "Giv os to konkrete forslag til, hvordan vi kan spare på dette område. " +
                  suggestion,
              )
            }
          >
            <Sparkles size={17} />
            Udforsk med Fjord
          </button>
        </section>
      </div>
      {children}
      {detail === "coverage" && (
        <Dialog title="Datagrundlag" close={() => setDetail("")}>
          <p>
            <b>Valgt periode</b>
            <br />
            {selectedDates}
          </p>
          <p>
            <b>{prior}</b>
            <br />
            {previousDates}
          </p>
          <p>
            Udgifterne følger købsdatoen, og tilbagebetalinger på kortet er
            trukket fra. Grafen stopper på den seneste importerede dato. Hvis
            der mangler kontoudtog, kan sammenligningen med den forrige periode
            være misvisende.
          </p>
          <p>
            Gennemsnit og median for {year} bygger på {report.months.length}{" "}
            måneder med udgifter. Måneder med ufuldstændige data tæller med.
            Måneder uden udgifter er udeladt.
          </p>
          <div className="list">
            {report.months.map((m) => (
              <div key={m}>
                {monthName(m)}
                <b>{money(report.monthly_totals[m], true)}</b>
              </div>
            ))}
          </div>
          <h3>Filer for begge perioder</h3>
          {report.coverage.map((i, n) => (
            <p key={n}>
              {i.account} · {shortDate(i.start)} – {shortDate(i.end)}
            </p>
          ))}
          <small>
            Datoerne viser fakturaperioden eller den første og sidste bogførte
            post i CSV-filen. Købsdatoer kan ligge uden for fakturaperioden.
          </small>
        </Dialog>
      )}
      {detail === "categories" && (
        <Dialog
          title="Sammenlign kategorier"
          variant="wide"
          close={() => setDetail("")}
        >
          <p>
            {selectedDates} sammenlignes med {previousDates}. Gennemsnit og
            median pr. måned bygger på {report.months.length} importerede
            måneder i {year}, også måneder med ufuldstændige data. Kategorier
            uden udgifter i en måned tæller som nul.
          </p>
          <div className="matrix">
            <div>
              <span>Kategori</span>
              <span title={selectedDates}>Valgt</span>
              <span title={previousDates}>Forrige</span>
              <span>Gns.</span>
              <span>Median</span>
            </div>
            {groups.map((g) => (
              <button
                key={g.more ? "group" : "cat:" + g.name}
                className="plain"
                onClick={() => openCategory(g.name)}
              >
                <span className="matrixCategory">
                  <CategoryIcon appearance={g.appearance} />
                  {book.labels[g.name]}
                </span>
                {["total", "last", "average", "median"].map((k) => (
                  <span key={k}>{money(g[k])}</span>
                ))}
              </button>
            ))}
          </div>
          <p>
            Beløb i kroner. Diagrammet viser kun kategorier med positive
            nettoudgifter.
          </p>
        </Dialog>
      )}
    </>
  );
}
