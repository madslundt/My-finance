import { useState, useEffect } from "react";
import { CategoryBadge } from "./Category";
import { goalAmount, goalInput } from "./Goals";
import { parseGoal } from "./goalData";
import { api, Dialog, monthName } from "./shared";

const bases = {
  median: "Samme som medianen",
  minus_5: "5 % under medianen",
  minus_10: "10 % under medianen",
};

export function GoalSuggestions({ initial, book, close, complete }) {
  const [proposal, setProposal] = useState(initial.items ? initial : null);
  const [selected, setSelected] = useState(new Set());
  const [edits, setEdits] = useState(new Map());
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { base_url, model, configured } = book.llm;

  useEffect(() => {
    if (proposal) return;
    let active = true;
    api("goals/suggest", { base_url, model })
      .then((data) => {
        if (active) setProposal(data);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [proposal, attempt, base_url, model]);

  const items = proposal?.items ?? [];
  const suggested = items.filter((item) => item.goal_cents != null);
  const manual = items.filter((item) => item.goal_cents == null);
  const all = suggested.every((item) => selected.has(item.category));
  const value = (item) =>
    edits.get(item.category) ?? goalInput(item.goal_cents);
  const chosen = items.filter((item) => selected.has(item.category));
  const invalid = chosen.some(
    (item) => !Number.isSafeInteger(parseGoal(value(item))),
  );

  function toggle(rows, checked) {
    const next = new Set(selected);
    for (const { category } of rows) {
      if (checked) next.add(category);
      else next.delete(category);
    }
    setSelected(next);
  }

  async function confirm() {
    setSaving(true);
    setError("");
    try {
      const changes = Object.fromEntries(
        chosen.map((item) => [
          item.category,
          {
            label: item.label,
            previous_goal: item.previous_goal,
            goal_cents: parseGoal(value(item)),
          },
        ]),
      );
      const result = await api("goals", changes, "PATCH");
      await complete(result.count, proposal);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  }

  function row(item) {
    const { category, label, previous_goal, median, basis } = item;
    const checked = selected.has(category);
    return (
      <div className="goalChoice" key={category} data-selected={checked}>
        <label className="check">
          <input
            type="checkbox"
            checked={checked}
            aria-label={"Vælg " + label}
            disabled={saving}
            onChange={(e) => toggle([item], e.target.checked)}
          />
          <span>
            <CategoryBadge book={book} name={category}>
              {label}
            </CategoryBadge>
            {previous_goal != null && (
              <small>Nuværende mål · {goalAmount(previous_goal)}</small>
            )}
            {median != null && <small>Median · {goalAmount(median)}</small>}
            {basis && (
              <small>
                Fjord ·{" "}
                {parseGoal(value(item)) !== item.goal_cents &&
                  goalAmount(item.goal_cents) + " · "}
                {bases[basis]}
              </small>
            )}
          </span>
        </label>
        <input
          aria-label={"Månedligt mål i kroner for " + label}
          inputMode="decimal"
          maxLength={24}
          placeholder="Beløb"
          value={value(item)}
          aria-invalid={
            checked && !Number.isSafeInteger(parseGoal(value(item)))
          }
          disabled={saving}
          onChange={(e) =>
            setEdits(new Map(edits).set(category, e.target.value))
          }
        />
      </div>
    );
  }
  return (
    <Dialog
      title="Forslag til månedlige mål"
      variant="manageDialog goalReview"
      close={() => !saving && close()}
    >
      {!proposal && !error && (
        <p role="status">Finder forslag til alle kategorier…</p>
      )}
      {proposal && (
        <>
          <p>
            Vælg de mål, I vil gemme. I kan rette beløbene i kroner. Kun
            markerede kategorier ændres.
          </p>
          {suggested.length > 0 && (
            <>
              <small>{proposal.months.map(monthName).join(" · ")}</small>
              {configured && suggested.some((item) => !item.basis) && (
                <small className="goalFallback">
                  Når modellen ikke har givet et brugbart forslag, vises kun den
                  beregnede median.
                </small>
              )}
              <div className="section goalSelect">
                <b>{suggested.length} forslag</b>
                <button
                  className="plain more"
                  disabled={saving}
                  onClick={() => toggle(suggested, !all)}
                >
                  {all ? "Fravælg alle forslag" : "Vælg alle forslag"}
                </button>
              </div>
            </>
          )}
          <div className="suggestions">
            {suggested.map(row)}
            {manual.length > 0 && (
              <details open={!suggested.length}>
                <summary>Uden forslag ({manual.length})</summary>
                <small>
                  For lidt historik til et mål. I kan selv skrive et beløb og
                  markere kategorien.
                </small>
                {manual.map(row)}
              </details>
            )}
          </div>
          {invalid && (
            <small role="alert">
              Angiv et beløb fra 0 kr. med højst to decimaler for hvert valgt
              mål.
            </small>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="manageButtons">
        <button disabled={saving} onClick={close}>
          Annuller
        </button>
        {error && (
          <button
            onClick={() => {
              setProposal(null);
              setSelected(new Set());
              setEdits(new Map());
              setError("");
              setAttempt(attempt + 1);
            }}
          >
            Hent igen
          </button>
        )}
        {proposal && (
          <button
            className="dark"
            disabled={saving || !chosen.length || invalid}
            onClick={confirm}
          >
            {saving ? "Gemmer…" : "Gem valgte mål (" + chosen.length + ")"}
          </button>
        )}
      </div>
    </Dialog>
  );
}
