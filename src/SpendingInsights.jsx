import { useState } from "react";
import { ArrowRight, Lightbulb, Sparkles } from "lucide-react";
import { costInCents } from "./insights";
import { Dialog, money, shortDate, sum } from "./shared";

export const amount = (cents) => money(cents, cents % 100 !== 0);

export function dateRange(start, end) {
  if (start === end) return shortDate(start);
  if (start.slice(0, 7) === end.slice(0, 7))
    return Number(start.slice(-2)) + ".–" + shortDate(end);
  return shortDate(start) + " – " + shortDate(end);
}

export function HistorySamples({ book, rows }) {
  const { segments, mode } = book.report.baseline;
  const [index, setIndex] = useState(0);
  if (mode === "all")
    return (
      <p>Vælg en kortere periode for at sammenligne med tidligere forbrug.</p>
    );
  if (!segments.length)
    return (
      <p>
        Der mangler historik. Fjord skal bruge mindst tre tidligere perioder med
        dækning på alle konti.
      </p>
    );
  const segment = segments[index] ?? segments[0];
  return (
    <>
      <p>
        {mode === "months"
          ? "Fjord beregner hver måned for sig. Samme måned i tidligere år får ekstra vægt. For en igangværende måned tæller kun de tilsvarende dage."
          : "Fjord bruger perioder med samme længde og ugedage."}{" "}
        Nyere perioder vejer tungere. Usædvanligt høje eller lave nettoudgifter
        får mindre vægt. En enkelt periode kan højst tælle 50 %.
      </p>
      {segments.length > 1 && (
        <select
          aria-label="Vis grundlag for måned"
          value={index}
          onChange={(e) => setIndex(Number(e.target.value))}
        >
          {segments.map((s, i) => (
            <option key={s.start} value={i}>
              {dateRange(s.start, s.end)}
            </option>
          ))}
        </select>
      )}
      <p>
        {segment.samples.length} tidligere perioder med dækning på alle konti.
        Beløbene vises før vægtning.
      </p>
      <div className="list historySamples">
        {segment.samples.map(({ start, end, weight, total }) => {
          const items = rows?.filter((r) => start <= r.day && r.day <= end);
          const label = (
            <>
              {dateRange(start, end)}
              <small>
                Vægt{" "}
                {weight.toLocaleString("da-DK", {
                  style: "percent",
                  maximumSignificantDigits: 3,
                })}
              </small>
            </>
          );
          return (
            <div key={segment.start + start}>
              {items?.length ? (
                <details>
                  <summary>
                    <b>{amount(sum(items))}</b>
                    {label}
                  </summary>
                  <Evidence rows={items} book={book} />
                </details>
              ) : (
                <>
                  <span>{label}</span>
                  <b>{amount(items ? 0 : total)}</b>
                </>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}

function Evidence({ rows, book }) {
  const [limit, setLimit] = useState(30);
  return (
    <>
      <div className="list">
        {rows.slice(0, limit).map((r) => (
          <div key={r.id}>
            <span>
              {r.merchant}
              <small>
                {shortDate(r.day)} · {r.account} · {book.labels[r.category]}
              </small>
            </span>
            <b className={r.cents < 0 ? "refund" : ""}>{amount(r.cents)}</b>
          </div>
        ))}
      </div>
      {rows.length > limit && (
        <button className="block" onClick={() => setLimit(limit + 30)}>
          Vis flere
        </button>
      )}
    </>
  );
}

export function SpendingDetail({ book, group, dates, close, openCategory }) {
  const [previous, setPrevious] = useState(!group.current.length);
  const rows = previous ? group.previous : group.current;
  const history = book.report.baseline;
  return (
    <Dialog title={group.name} close={close} variant="spendingDetail">
      <div className="evidencePeriods">
        {[group.current, group.previous].map((items, i) => (
          <button
            key={i}
            aria-pressed={previous === !!i}
            onClick={() => setPrevious(!!i)}
          >
            <small>{dates[i]}</small>
            {i === 1 && history
              ? amount(history.total === null ? null : group.last)
              : items.length
                ? amount(sum(items))
                : "Ingen poster"}
          </button>
        ))}
      </div>
      {previous && history ? (
        <HistorySamples book={book} rows={rows} />
      ) : (
        <Evidence key={String(previous)} rows={rows} book={book} />
      )}
      {group.category && !previous && rows.length > 0 && (
        <button className="block" onClick={() => openCategory(group.category)}>
          Åbn i Posteringer <ArrowRight size={16} />
        </button>
      )}
    </Dialog>
  );
}

export function Insight({ focus, direction, show, history }) {
  if (!focus) return null;
  const { name, current, previous, total, last } = focus;
  const changes = direction !== 0;
  const purchases =
    current.every((r) => r.cents > 0) && previous.every((r) => r.cents > 0);
  return (
    <div className="insight">
      <p>
        {changes ? (
          <>
            {purchases ? "I har brugt " : "Nettoudgiften er "}
            <b>
              {amount(Math.abs(total - last))}{" "}
              {purchases
                ? direction > 0
                  ? "mere"
                  : "mindre"
                : direction > 0
                  ? "højere"
                  : "lavere"}
            </b>{" "}
            hos {name}
            {history ? (
              <> end normalt. Typisk {amount(last)}</>
            ) : (
              <>
                . {current.length}{" "}
                {purchases ? "køb" : current.length === 1 ? "post" : "poster"}{" "}
                mod {previous.length} i den anden periode.
              </>
            )}
          </>
        ) : (
          <>
            Den største nettoudgift er hos {name}. I alt <b>{amount(total)}</b>{" "}
            fordelt på {current.length}{" "}
            {current.length === 1 ? "post" : "poster"}.
          </>
        )}
      </p>
      <button className="plain more" onClick={show}>
        Se posteringer <ArrowRight size={16} />
      </button>
    </div>
  );
}

const titles = {
  "Dining & takeaway": "Spis hjemme én gang",
  Groceries: "Prøv et mindre indkøb",
  Leisure: "Prøv en billigere aktivitet",
  Subscriptions: "Tjek jeres abonnement",
  Shopping: "Spring ét køb over",
};

function priceDifference(baseline, cost) {
  const change = baseline - cost;
  if (change === 0) return "Samme pris";
  return amount(Math.abs(change)) + (change > 0 ? " mindre" : " mere");
}

function Calculator({ example, book, close, value, apply }) {
  const [draft, setDraft] = useState(
    value === null
      ? ""
      : (value / 100).toLocaleString("da-DK", { useGrouping: false }),
  );
  const cost = costInCents(draft);
  const { shop, category, baseline } = example;
  return (
    <Dialog title="Prøv med egne tal" close={close} variant="spendingDetail">
      <p>
        {category === "Subscriptions" ? (
          <>
            Seneste betaling til {shop.name} i perioden var på{" "}
            {amount(baseline)}
          </>
        ) : (
          <>
            {shop.current.length} køb hos {shop.name} for i alt{" "}
            {amount(shop.total)} Det svarer til {amount(baseline)} pr. køb.
          </>
        )}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (cost !== null) apply(cost);
        }}
      >
        <label>
          {category === "Dining & takeaway"
            ? "Pris for et måltid hjemme"
            : "Pris for alternativet"}{" "}
          i kr.
          <input
            inputMode="decimal"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            aria-invalid={draft !== "" && cost === null}
          />
        </label>
        <output aria-live="polite">
          {draft === ""
            ? "Indtast en pris for at se forskellen."
            : cost === null
              ? "Angiv et beløb fra 0 kr. med højst to decimaler."
              : priceDifference(baseline, cost)}
        </output>
        <small>Regneeksemplet ændrer ikke jeres posteringer.</small>
        <button type="submit" className="dark block" disabled={cost === null}>
          Vis i overblikket
        </button>
      </form>
      <details>
        <summary>Se posteringer hos {shop.name}</summary>
        <Evidence rows={shop.current} book={book} />
      </details>
    </Dialog>
  );
}

export function Savings({ example, book, ask }) {
  const [cost, setCost] = useState(
    example?.category === "Dining & takeaway" ? null : example?.alternative,
  );
  const [editing, setEditing] = useState(false);
  const { shop, category, baseline, alternative } = example ?? {};
  return (
    <section className="panel idea">
      <div className="tipLabel">
        <Lightbulb size={17} />
        Spareforslag
      </div>
      {!example ? (
        <>
          <h2>
            {book.report.count
              ? "Ikke nok køb til et forslag"
              : "Ingen køb i perioden"}
          </h2>
          <p>
            {book.report.count
              ? "Prøv en længere periode med flere køb samme sted. Så kan Fjord regne på et konkret alternativ."
              : "Vælg en periode med udgifter, eller importér flere posteringer."}
          </p>
        </>
      ) : (
        <>
          <h2>{titles[category]}</h2>
          <p>
            {category === "Subscriptions" ? (
              <>
                I betalte senest <b>{amount(baseline)}</b> til {shop.name} i
                perioden. Bruger I stadig tjenesten?
              </>
            ) : category === "Dining & takeaway" ? (
              <>
                I har handlet {shop.current.length} gange hos {shop.name}. Hvad
                koster et måltid hjemme hos jer?
              </>
            ) : (
              <>
                I har brugt <b>{amount(baseline)}</b> i snit på{" "}
                {shop.current.length} køb hos {shop.name}.
                {category === "Groceries" && cost === alternative && (
                  <> Et mindre køb var på {amount(alternative)}</>
                )}
              </>
            )}
          </p>
          <strong className="estimate">
            {cost === null ? amount(baseline) : priceDifference(baseline, cost)}
          </strong>
          <small>
            {cost === null
              ? "Gennemsnit pr. køb hos " + shop.name
              : cost === 0
                ? category === "Subscriptions"
                  ? "Hvis prisen er uændret, og I kan opsige inden næste betaling."
                  : "Hvis I undværer ét gennemsnitligt køb."
                : "Hvis I én gang bruger " +
                  amount(cost) +
                  " i stedet for " +
                  amount(baseline)}
          </small>
          <div className="tipButtons">
            <button className="dark" onClick={() => setEditing(true)}>
              Prøv med egne tal <ArrowRight size={16} />
            </button>
            {book.llm.configured && (
              <button
                onClick={() =>
                  ask(
                    "Hvordan kan vi bruge mindre i kategorien " +
                      book.labels[category] +
                      "? Tag udgangspunkt i vores posteringer i den valgte periode.",
                  )
                }
              >
                <Sparkles size={16} />
                Spørg Fjord
              </button>
            )}
          </div>
          {editing && (
            <Calculator
              example={example}
              book={book}
              value={cost}
              close={() => setEditing(false)}
              apply={(v) => {
                setCost(v);
                setEditing(false);
              }}
            />
          )}
        </>
      )}
    </section>
  );
}
