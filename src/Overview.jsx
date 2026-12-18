import {
  daysBetween,
  addDays,
  comparisons,
  comparisonLabel,
  calendarPeriod,
  isoWeekNumber,
} from "./periods";
import { useState, useMemo } from "react";
import { Info, ChevronRight } from "lucide-react";
import { money, More, monthName, shortDate, Dialog } from "./shared";
import { CategoryIcon, categoryStyle } from "./Category";
import { MonthlyGoals } from "./Goals";
import { spendingInsights } from "./insights";
import {
  amount,
  dateRange,
  HistorySamples,
  Insight,
  Savings,
  SpendingDetail,
} from "./SpendingInsights";
import {
  spendingSeries,
  groupedSeries,
  chartGrouping,
  spendingScale,
  areaPath,
  columnPath,
} from "./spendingChart";

function labelsFor(period, days) {
  const { start, kind } = period;
  if (
    (kind === "year" && days > 90) ||
    (kind === "rolling" && period.span === 12)
  )
    return Array.from({ length: 12 }, (_, i) => {
      const date = calendarPeriod("month", start, i).start;
      return {
        day: daysBetween(start, date),
        label: new Date(date).toLocaleDateString("da-DK", {
          month: "short",
          timeZone: "UTC",
        }),
      };
    }).filter((tick) => tick.day < days);
  const ticks = [];
  const month = kind === "month";
  const step = month ? 2 : Math.ceil(days / 10);
  for (let n = 0; n < days; n += step) {
    if (days > 8 && n !== days - 1 && n > days - 1 - step * 0.48) break;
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
function groupTicks(points, weekly) {
  const count = points.length;
  const stride = Math.ceil(count / (count > 12 ? 7 : 12));
  return points
    .filter((p) => p.day % stride === 0)
    .map(({ day, start }) => ({
      day,
      label: weekly
        ? `Uge ${isoWeekNumber(start)}`
        : new Date(start).toLocaleDateString("da-DK", {
            timeZone: "UTC",
            month: "short",
            year: count > 12 ? "2-digit" : undefined,
          }),
    }));
}

function groupLabel(point, weekly) {
  return weekly || point.partial
    ? dateRange(point.start, point.end)
    : monthName(point.start.slice(0, 7));
}

function chartLayout(book, report, grouping) {
  const {
    points: current,
    bands,
    min: lower,
    max: upper,
    last: groupedLast,
  } = grouping
    ? groupedSeries(book, report, grouping)
    : spendingSeries(report.start, report.end, book, true);
  const grouped = !!grouping;
  const last = grouped
    ? groupedLast
    : report.baseline
      ? (report.baseline.series ?? []).map((value, day) => ({ day, value }))
      : report.last === null
        ? []
        : spendingSeries(report.previous_start, report.previous_end, book)
            .points;
  const days = grouped
    ? current.length
    : daysBetween(report.start, report.end) + 1;
  const width = Math.max(days - 1, last.at(-1)?.day ?? 0);
  const max = last.reduce((n, p) => Math.max(n, p.value), upper);
  const { top, unit, y } = spendingScale(max);
  const x = grouped
    ? (d) => ((d + 0.5) * 100) / days
    : (d) => (width ? (d * 100) / width : 50);
  // A single date occupies one column. Keep the date and marker centered.
  const span = (points) =>
    !grouped && !width && points.length
      ? [
          { ...points[0], day: 0 },
          { ...points[0], day: 1 },
        ]
      : points;
  const pathX = grouped || width ? x : (day) => day * 100;
  const line = (a) =>
    span(a)
      .map((v, i, points) =>
        v.value == null
          ? ""
          : (points[i - 1]?.value != null ? "L" : "M") +
            pathX(v.day) +
            " " +
            y(v.value),
      )
      .join(" ");
  const layers = bands.map(({ category, values, median }) => ({
    median,
    category,
    values,
    label: book.labels[category],
    color: categoryStyle(book, category).color,
    path: grouped
      ? columnPath(values, x, y, days)
      : areaPath(span(values), pathX, y),
  }));
  return {
    current,
    last,
    days,
    width,
    top,
    unit,
    x,
    y,
    layers,
    currentLine: line(current),
    comparisonLine: line(last),
    refunds: lower < 0 || last.some((p) => p.value < 0),
  };
}

function SpendingChart({ period, book, report, dates }) {
  const [grouped, setGrouped] = useState(false);
  const kind = chartGrouping(period);
  const grouping = grouped ? kind : null;
  const tooLong = grouped && daysBetween(report.start, report.end) > 36525;
  const layout = useMemo(
    () => (tooLong ? null : chartLayout(book, report, grouping)),
    [book, report, grouping, tooLong],
  );
  return (
    <div className="chart">
      <div className="chartHeader">
        <div className="key">
          <span>{dates[0]}</span>
          {layout?.last.length > 0 && <span>{dates[1]}</span>}
        </div>
        <div className="chartMode" role="group" aria-label="Vis forbrug">
          <button
            type="button"
            aria-pressed={!grouped}
            onClick={() => setGrouped(false)}
          >
            Akkumuleret
          </button>
          <button
            type="button"
            aria-pressed={grouped}
            onClick={() => setGrouped(true)}
          >
            {kind === "week" ? "Pr. uge" : "Pr. måned"}
          </button>
        </div>
      </div>
      {tooLong ? (
        <p>Vælg en kortere periode for at se forbrug pr. måned.</p>
      ) : (
        <Chart
          key={JSON.stringify([
            report.start,
            report.end,
            book.comparison,
            report.category_filter,
            grouping,
          ])}
          {...{ period, report, dates, layout, grouping }}
        />
      )}
    </div>
  );
}

function Chart({ period, report, dates, grouping, layout }) {
  const grouped = !!grouping;
  const weekly = grouping === "week";
  const interval = weekly ? "uge" : "måned";
  const [hover, setHover] = useState(null);
  const [highlight, setHighlight] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const {
    current,
    last,
    days,
    width,
    top,
    unit,
    x,
    y,
    layers,
    currentLine,
    comparisonLine,
    refunds,
  } = layout;
  const ticks = useMemo(
    () => (grouped ? groupTicks(current, weekly) : labelsFor(period, days)),
    [period, days, grouped, weekly, current],
  );
  const day = hover?.day ?? current.at(-1)?.day ?? 0;
  const showMedians = grouped && !hover;
  const active = highlight ?? hover?.category;
  const focused = layers.find((layer) => layer.category === active);
  const pointIndex =
    day > (current.at(-1)?.day ?? -1)
      ? -1
      : current.findLastIndex((p) => p.day <= day);
  const point = current[pointIndex];
  const total = point?.value;
  const amountAt = (layer) =>
    total == null ? null : layer.values[pointIndex]?.amount;
  const comparison =
    day <= last.at(-1)?.day ? last.findLast((p) => p.day <= day)?.value : null;
  const date = grouped
    ? groupLabel(point, weekly)
    : shortDate(addDays(period.start, day));
  const value = grouped && total == null ? "Ingen data" : money(total);
  const priorLabel =
    comparison == null
      ? ""
      : report.baseline
        ? "Typisk"
        : grouped
          ? groupLabel(last[day], weekly)
          : shortDate(addDays(report.previous_start, day));
  const partial = grouped && current.some((p) => p.partial || p.incomplete);
  function inspect(e) {
    const box = e.currentTarget.getBoundingClientRect();
    const fraction = (e.clientX - box.left) / box.width;
    const index = grouped
      ? Math.floor(fraction * days)
      : Math.round(fraction * width);
    const day = Math.max(0, Math.min(width, index));
    const category = e.target.dataset.category;
    setHover((prev) =>
      prev?.day === day && prev.category === category
        ? prev
        : { day, category },
    );
  }
  function navigate(e) {
    const target = {
      ArrowLeft: day - 1,
      ArrowRight: day + 1,
      Home: 0,
      End: width,
    }[e.key];
    if (e.key === "Escape") {
      setHover(null);
      setHighlight(null);
      return;
    }
    if (target === undefined) return;
    e.preventDefault();
    setHover({ day: Math.max(0, Math.min(width, target)) });
  }
  return (
    <>
      <div
        className="plot"
        tabIndex={0}
        role="slider"
        aria-label={grouped ? "Udgifter pr. " + interval : "Udgifter pr. dato"}
        aria-valuemin={0}
        aria-valuemax={width}
        aria-valuenow={day}
        aria-valuetext={[
          date,
          value,
          point?.incomplete && total != null && "Ufuldstændige data",
          focused && focused.label + " " + money(amountAt(focused)),
          comparison != null &&
            (grouped ? priorLabel : dates[1]) + " " + money(comparison),
        ]
          .filter(Boolean)
          .join(", ")}
        onKeyDown={navigate}
        onBlur={() => setHover(null)}
        onPointerLeave={(e) => {
          if (e.pointerType !== "touch") setHover(null);
        }}
        onPointerDown={inspect}
        onPointerMove={inspect}
      >
        {Array.from({ length: top + 1 }, (_, i) => (
          <div
            className={refunds && top === i ? "gridline zero" : "gridline"}
            key={i}
            style={{ top: y((top - i) * unit) + "%" }}
          >
            <span>{money((top - i) * unit, unit % 100 !== 0)}</span>
          </div>
        ))}
        {ticks.map(({ day, label }, i) => (
          <span
            className={
              "xlabel " +
              (i % 2 && days > 5 ? "minor " : "") +
              (grouped
                ? "monthTick"
                : day === 0
                  ? "first"
                  : day === width
                    ? "final"
                    : "")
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
          aria-label={
            grouped
              ? "Nettoudgifter pr. " + interval + " i kroner"
              : "Samlede udgifter dag for dag i kroner"
          }
        >
          {layers.map((layer) => (
            <path
              key={layer.category}
              data-category={layer.category}
              d={layer.path}
              fill={layer.color}
              fillOpacity={!focused ? 0.53 : layer === focused ? 0.87 : 0.19}
              stroke="var(--paper)"
              strokeWidth="0.65"
              vectorEffect="non-scaling-stroke"
              pointerEvents="fill"
            />
          ))}
          <path
            pointerEvents="none"
            d={comparisonLine}
            vectorEffect="non-scaling-stroke"
            fill="none"
            stroke="var(--muted)"
            strokeWidth="1.8"
            strokeDasharray="5 5"
            strokeLinecap="round"
          />
          <path
            pointerEvents="none"
            d={currentLine}
            vectorEffect="non-scaling-stroke"
            fill="none"
            stroke="var(--chart-current)"
            strokeWidth="3"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </svg>
        {grouped &&
          [last, current].map((points, i) =>
            points.map((p) =>
              p.value == null ? null : (
                <i
                  key={p.day}
                  className={
                    "end monthPoint" +
                    (i ? "" : " priorPoint") +
                    (p.incomplete || (i && p.partial) ? " partialPoint" : "")
                  }
                  style={{ left: x(p.day) + "%", top: y(p.value) + "%" }}
                />
              ),
            ),
          )}
        {!grouped && current.length > 0 && (
          <i
            className="end"
            style={{
              left: x(current.at(-1).day) + "%",
              top: y(current.at(-1).value) + "%",
            }}
          />
        )}
        {hover && (
          <>
            <div className="cursor" style={{ left: x(day) + "%" }} />
            <div
              className={"tooltip " + (day >= width / 2 ? "flip" : "")}
              style={{ "--position": x(day) + "%" }}
            >
              {day < days && (
                <div>
                  {date} · {value}
                  {point?.incomplete && total != null && (
                    <div>Ufuldstændige data</div>
                  )}
                </div>
              )}
              {comparison != null && (
                <div>
                  {priorLabel} · {money(comparison)}
                </div>
              )}
              {focused && total != null && (
                <div className="bandValue">
                  <i style={{ background: focused.color }} />
                  <span>{focused.label}</span> {money(amountAt(focused))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
      {layers.length > 0 && (
        <div className="bandKey" aria-label="Farver for kategorier">
          {(grouped || highlight || expanded) && (
            <small className="legendDate">
              {showMedians
                ? "Median pr. " + interval
                : grouped
                  ? date
                  : "Til og med " + date}
            </small>
          )}
          {(expanded ? layers : layers.slice(0, 5)).map((layer) => (
            <button
              key={layer.category}
              type="button"
              className="plain"
              aria-pressed={highlight === layer.category}
              data-active={focused === layer}
              onClick={() =>
                setHighlight(
                  highlight === layer.category ? null : layer.category,
                )
              }
            >
              <i style={{ background: layer.color }} />
              <span>{layer.label}</span>
              {(grouped || highlight === layer.category || expanded) && (
                <b
                  title={money(
                    showMedians ? layer.median : amountAt(layer),
                    true,
                  )}
                >
                  {money(showMedians ? layer.median : amountAt(layer))}
                </b>
              )}
            </button>
          ))}
          {layers.length > 5 && (
            <button
              className="plain bandMore"
              aria-expanded={expanded}
              onClick={() => {
                setExpanded(!expanded);
                setHighlight(null);
              }}
            >
              {expanded ? "Vis færre" : "+" + (layers.length - 5) + " flere"}
            </button>
          )}
        </div>
      )}
      {partial && (
        <small className="refundNote">
          Åbne punkter viser delvise {weekly ? "uger" : "måneder"}. Huller i den
          blå linje betyder, at der mangler data.
        </small>
      )}
      {refunds && (
        <small className="refundNote">
          Grafen stopper ved nul. Tilbagebetalinger indgår i nettobeløbene. Tryk
          på grafen for at se beløbene med fortegn.
        </small>
      )}
    </>
  );
}

function Change({ difference }) {
  if (difference === null) return <span>—</span>;
  return (
    <b className={difference > 0 ? "up" : difference < 0 ? "down" : ""}>
      {difference > 0 ? "+" : difference < 0 ? "−" : ""}
      {amount(Math.abs(difference))}
    </b>
  );
}

export function Overview({
  book,
  period,
  report,
  changeComparison,
  openCategory,
  editGoal,
  ask,
  children,
}) {
  const [detail, setDetail] = useState("");
  const { baseline } = report;
  const groups = Object.entries(report.categories).map(([name, data]) => ({
    name,
    ...data,
    last: baseline
      ? baseline.total === null
        ? null
        : (baseline.categories[name] ?? 0)
      : data.last,
    appearance: categoryStyle(book, name),
  }));
  const [sort, setSort] = useState("total");
  const {
    complete,
    comparable,
    reference,
    weights,
    focus,
    direction,
    example,
  } = useMemo(() => spendingInsights(book), [book]);
  const active = groups.filter(
    (g) => g.total !== 0 || (comparable && g.last !== 0),
  );
  const order = comparable ? sort : "total";
  if (order === "change")
    active.sort((a, b) => b.total - b.last - (a.total - a.last));
  const prior = comparisonLabel(period, book.comparison);
  const year = report.end.slice(0, 4);
  const selectedDates = dateRange(report.start, report.end);
  const previousDates = baseline
    ? prior
    : dateRange(report.previous_start, report.previous_end);
  const dates = [selectedDates, previousDates];
  // The final month may use a shorter prefix of the same historical months.
  const samples = baseline?.segments.flatMap((s) => s.samples) ?? [];
  const historyCount = new Set(samples.map((s) => s.start)).size;
  const ranges = [report, ...samples];
  const close = () => setDetail("");
  let evidence = detail === "focus" ? focus : null;
  if (detail.category) {
    const rows = book.rows.filter(
      (r) => !r.excluded && r.category === detail.category,
    );
    evidence = {
      name: book.labels[detail.category],
      category: detail.category,
      last: groups.find((g) => g.name === detail.category)?.last,
      current: rows.filter((r) => r.day >= report.start && r.day <= report.end),
      previous: rows.filter((r) =>
        weights
          ? weights.has(r.day)
          : r.day >= report.previous_start && r.day <= report.previous_end,
      ),
    };
  }
  return (
    <>
      <div className="panel hero">
        <div className="summary">
          <div className="label">
            {period.end === report.end
              ? "Udgifter i alt"
              : "Udgifter indtil nu"}
            <button
              className="plain"
              aria-label="Om datagrundlaget"
              onClick={() => setDetail("coverage")}
            >
              <Info size={16} />
              {!complete ? "Ufuldstændige data" : "Datagrundlag"}
            </button>
          </div>
          <strong className="big" title={money(report.total, true)}>
            {money(report.total)}
          </strong>
          <div className="delta">
            {!report.count && !comparable ? (
              "Ingen udgifter i perioden"
            ) : baseline && reference === null ? (
              baseline.mode === "all" ? (
                "Vælg en kortere periode for at sammenligne."
              ) : (
                "Der mangler historik til at beregne typisk forbrug."
              )
            ) : reference === null ? (
              "Ingen data at sammenligne med"
            ) : !complete ? (
              baseline ? (
                "Der mangler data for den valgte periode."
              ) : (
                "Filerne dækker ikke begge perioder."
              )
            ) : (
              <>
                <Change difference={report.total - reference} /> i forhold til{" "}
                {baseline ? "typisk forbrug" : previousDates}
              </>
            )}
          </div>
          <Insight
            history={baseline}
            focus={focus}
            direction={direction}
            show={() => setDetail("focus")}
          />
          <div className="comparisons">
            <div className="comparisonChoice">
              <label htmlFor="comparison">Sammenlign med</label>
              <select
                id="comparison"
                title={previousDates}
                value={book.comparison}
                onChange={(event) => changeComparison(event.target.value)}
              >
                {Object.entries(comparisons).map(([value, name]) => (
                  <option value={value} key={value}>
                    {name}
                  </option>
                ))}
              </select>
              <b title={money(reference, true)}>{money(reference)}</b>
            </div>
            {baseline && baseline.mode !== "all" && (
              <small>
                {historyCount
                  ? `Baseret på ${historyCount} tidligere ${baseline.mode === "months" ? "måneder" : "perioder"}`
                  : "Kræver mindst 3 dækkede perioder"}
              </small>
            )}
            {!baseline && reference === null && <small>{previousDates}</small>}
          </div>
        </div>
        <SpendingChart {...{ period, book, report, dates }} />
      </div>
      {period.kind === "month" && (
        <MonthlyGoals book={book} report={report} edit={editGoal} />
      )}
      <div className="pair">
        <section className="panel bycat">
          <div className="section">
            <h2>Kategorier</h2>
            {comparable && (
              <select
                aria-label="Sortér kategorier"
                value={order}
                onChange={(e) => setSort(e.target.value)}
              >
                <option value="total">Største udgift</option>
                <option value="change">Største stigning</option>
              </select>
            )}
            <More onClick={() => setDetail("categories")} />
          </div>
          {active.length === 0 ? (
            <p className="emptyRange">
              Ingen nettoudgifter i den valgte periode.
            </p>
          ) : (
            <div className="legend">
              <div className="categoryColumns">
                <span>Kategori</span>
                <span>Udgifter</span>
                <span>Ændring</span>
              </div>
              {active.slice(0, 6).map((g) => (
                <button
                  className="plain categoryColumns"
                  key={g.name}
                  onClick={() => setDetail({ category: g.name })}
                >
                  <span>
                    <CategoryIcon appearance={g.appearance} />
                    {book.labels[g.name]}
                  </span>
                  <span title={money(g.total, true)}>{money(g.total)}</span>
                  <Change difference={comparable ? g.total - g.last : null} />
                  <ChevronRight size={14} />
                </button>
              ))}
            </div>
          )}
        </section>
        <Savings
          key={JSON.stringify([
            report.start,
            report.end,
            example?.shop.name,
            example?.category,
            example?.baseline,
            example?.alternative,
          ])}
          {...{ example, book, ask }}
        />
      </div>
      {evidence && (
        <SpendingDetail
          group={evidence}
          {...{ book, dates, close, openCategory }}
        />
      )}
      {children}
      {detail === "coverage" && (
        <Dialog title="Datagrundlag" close={() => setDetail("")}>
          <p>
            <b>Valgt periode</b>
            <br />
            {selectedDates}
          </p>
          {report.category_filter && (
            <p>
              <b>Valgte kategorier</b>
              <br />
              {report.category_filter.map((key) => book.labels[key]).join(", ")}
            </p>
          )}
          {baseline ? (
            <>
              <h3>
                {prior} · {amount(reference)}
              </h3>
              <HistorySamples book={book} />
            </>
          ) : (
            <p>
              <b>{prior}</b>
              <br />
              {previousDates}
            </p>
          )}
          <p>
            Udgifterne følger købsdatoen, og tilbagebetalinger på kortet er
            trukket fra. Grafen stopper på den seneste importerede dato. Hvis
            der mangler kontoudtog, kan sammenligningen være misvisende.
            {!baseline &&
              report.previous_end >= period.start &&
              " Perioderne overlapper. Køb på fælles datoer indgår i begge beløb."}
          </p>
          <div className="list">
            <div>
              Gns. pr. måned i {year}
              <b>{money(report.average, true)}</b>
            </div>
            <div>
              Median pr. måned i {year}
              <b>{money(report.median, true)}</b>
            </div>
          </div>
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
          <h3>
            {baseline
              ? "Filer for perioden og beregningsgrundlaget"
              : "Filer for begge perioder"}
          </h3>
          {(baseline
            ? book.imports.filter((file) =>
                ranges.some((r) => file.start <= r.end && file.end >= r.start),
              )
            : report.coverage
          ).map((i, n) => (
            <p key={n}>
              {i.account} · {shortDate(i.start)} – {shortDate(i.end)}
            </p>
          ))}
          <small>
            Datoerne viser fakturaperioden eller den første og sidste bogførte
            post i CSV-filen. For bankforbindelser vises den hentede periode.
            Købsdatoer kan ligge uden for fakturaperioden.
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
            {selectedDates} sammenlignes med{" "}
            {baseline ? "typisk forbrug" : previousDates}. Gennemsnit og median
            pr. måned bygger på {report.months.length} importerede måneder i{" "}
            {year}, også måneder med ufuldstændige data. Kategorier uden
            udgifter i en måned tæller som nul.
          </p>
          <div className="matrix">
            <div>
              <span>Kategori</span>
              <span title={selectedDates}>Valgt</span>
              <span title={previousDates}>
                {baseline ? "Typisk" : "Tidligere"}
              </span>
              <span>Gns.</span>
              <span>Median</span>
            </div>
            {groups.map((g) => (
              <button
                key={g.name}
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
          <p>Beløb i kroner efter tilbagebetalinger.</p>
        </Dialog>
      )}
    </>
  );
}
