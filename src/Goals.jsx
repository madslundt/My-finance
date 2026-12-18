import { ChevronRight, Sparkles } from "lucide-react";
import { CategoryBadge, CategoryIcon, categoryStyle } from "./Category";
import { coverageFor } from "./insights";
import { monthlyProgress } from "./goalData";
import { money, monthName } from "./shared";

export const goalAmount = (cents) => money(cents, cents % 100 !== 0);

export function goalInput(cents) {
  return cents == null
    ? ""
    : (cents / 100).toLocaleString("da-DK", { maximumFractionDigits: 2 });
}

export function GoalFields({ book, category, value, onChange, invalid, ask }) {
  const saved = Object.hasOwn(book.goals, category)
    ? book.goals[category]
    : null;
  const { months, medians } = book.goal_history;
  const median = Object.hasOwn(medians, category) ? medians[category] : null;
  return (
    <>
      <p>
        <CategoryBadge book={book} name={category} />
      </p>
      <p>
        Vælg, hvor meget I højst vil bruge pr. kalendermåned.
        {saved != null && (
          <>
            {" "}
            Jeres nuværende mål er <b>{goalAmount(saved)}</b>
          </>
        )}
      </p>
      <label>
        Månedligt mål i kroner
        <input
          autoFocus
          inputMode="decimal"
          maxLength={24}
          placeholder="Fx 1.500"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={invalid}
        />
      </label>
      {invalid && (
        <small role="alert">
          Brug et beløb fra 0 kr. med højst to decimaler, fx 1.250,50.
        </small>
      )}
      {saved != null &&
        (value.trim() ? (
          <button className="plain more clearGoal" onClick={() => onChange("")}>
            Fjern mål
          </button>
        ) : (
          <p>Målet fjernes, når I bekræfter ændringen.</p>
        ))}
      {median != null ? (
        <div className="goalHint">
          <b>Median pr. måned · {goalAmount(median)}</b>
          <small>{months.map(monthName).join(" · ")}</small>
          <div>
            <button onClick={() => onChange(goalInput(median))}>
              Brug median
            </button>
            {book.llm.configured && (
              <button
                disabled={!ask}
                onClick={() =>
                  ask(
                    `Foreslå et månedligt mål for kategorien “${book.labels[category]}” ud fra vores forbrug.`,
                  )
                }
              >
                <Sparkles size={16} /> Få forslag fra Fjord
              </button>
            )}
          </div>
        </div>
      ) : (
        <small className="goalHint">
          Fjord bruger op til seks hele måneder fra det seneste år. Forslag
          kræver en positiv median og nettoudgifter i mindst tre dækkede
          måneder. I kan altid selv vælge et beløb.
        </small>
      )}
    </>
  );
}

export function MonthlyGoals({ book, report, edit }) {
  const items = monthlyProgress(book.goals, report);
  if (!items.length) return null;
  const covered = coverageFor(book.imports)(report.start, report.end);
  return (
    <section className="panel goals">
      <div className="section">
        <h2>Månedlige mål</h2>
        <small>{monthName(report.start.slice(0, 7))}</small>
      </div>
      {!covered && (
        <small>Ufuldstændige data · Kun importerede udgifter er med.</small>
      )}
      <div className="goalList">
        {items.map(({ key, limit, spent, remaining, fraction }) => {
          const style = categoryStyle(book, key);
          return (
            <button
              key={key}
              className="plain goalStatus"
              onClick={() => edit(key)}
              data-over={remaining < 0}
            >
              <CategoryIcon appearance={style} />
              <span>
                <span className="goalLine">
                  <b>{book.labels[key]}</b>
                  <span>
                    {spent == null ? "Mål · " : goalAmount(spent) + " af "}
                    {goalAmount(limit)}
                  </span>
                </span>
                <span className="goalTrack">
                  <span
                    style={{
                      width: fraction * 100 + "%",
                      background: remaining < 0 ? "var(--error)" : style.color,
                    }}
                  />
                </span>
                <small>
                  {remaining == null
                    ? "Ingen registrerede udgifter"
                    : remaining < 0
                      ? goalAmount(-remaining) + " over målet"
                      : goalAmount(remaining) + " tilbage"}
                </small>
              </span>
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          );
        })}
      </div>
    </section>
  );
}
