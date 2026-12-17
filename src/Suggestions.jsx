import { useEffect, useState } from "react";
import { ArrowRight, ChevronDown } from "lucide-react";
import { CategoryBadge } from "./Category";
import { api, Dialog, money, shortDate, sum } from "./shared";
import "./suggestions.css";

const plan = { action: "suggest" };

function groupSuggestions(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.target)) groups.set(row.target, []);
    groups.get(row.target).push(row);
  }
  return [...groups].sort((a, b) => b[1].length - a[1].length);
}

function SuggestionGroup({ book, target, rows, selected, toggle, busy }) {
  const [expanded, setExpanded] = useState(false);
  const count = rows.filter((row) => selected.has(row.id)).length;
  return (
    <div className="suggestionGroup">
      <div className="suggestionHeader">
        <input
          type="checkbox"
          aria-label={"Vælg alle i " + book.labels[target]}
          checked={count === rows.length}
          ref={(el) => {
            if (el) el.indeterminate = count > 0 && count < rows.length;
          }}
          disabled={busy}
          onChange={(e) => toggle(rows, e.target.checked)}
        />
        <button
          className="plain"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <span>
            <CategoryBadge book={book} name={target} />
            <small>
              {count} af {rows.length} valgt · {money(sum(rows), true)} i alt
            </small>
          </span>
          <ChevronDown size={18} />
        </button>
      </div>
      {expanded &&
        rows.map((row) => (
          <label key={row.id} className="check">
            <input
              type="checkbox"
              checked={selected.has(row.id)}
              onChange={(e) => toggle([row], e.target.checked)}
              disabled={busy}
            />
            <span>
              {row.merchant}
              <small>{shortDate(row.day)}</small>
            </span>
            <b>{money(row.cents, true)}</b>
          </label>
        ))}
    </div>
  );
}

export function Suggestions({ book, close, complete, showMissing }) {
  const [preview, setPreview] = useState();
  const [selected, setSelected] = useState(new Set());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    api("categories/preview", plan)
      .then((data) => {
        if (active)
          setPreview({ ...data, groups: groupSuggestions(data.rows) });
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [attempt]);

  function toggle(rows, checked) {
    const next = new Set(selected);
    for (const { id } of rows) {
      if (checked) next.add(id);
      else next.delete(id);
    }
    setSelected(next);
  }

  async function confirm() {
    setBusy(true);
    try {
      const result = await api("categories/confirm", {
        plan,
        token: preview.token,
        selected_ids: [...selected],
      });
      await complete(result.count, plan);
    } catch (e) {
      setError(e.message);
      setPreview(null);
      setSelected(new Set());
    } finally {
      setBusy(false);
    }
  }

  const unmatched = preview?.without_suggestion_ids;
  const count = preview?.rows.length;
  return (
    <Dialog
      title="Kategoriforslag"
      variant="manageDialog"
      close={() => !busy && close()}
    >
      {error ? (
        <p role="alert">{error}</p>
      ) : !preview ? (
        <p role="status">Finder forslag…</p>
      ) : !count && !unmatched.length ? (
        <p>Alle medregnede posteringer har en kategori.</p>
      ) : !count ? (
        <p>
          {unmatched.length === 1
            ? "Den ukategoriserede postering har intet forslag."
            : `Ingen af de ${unmatched.length} ukategoriserede posteringer har et forslag.`}{" "}
          Åbn en postering for at vælge en kategori og eventuelt gemme en regel.
        </p>
      ) : (
        <>
          <div className="suggestionSummary">
            <b>
              Forslag til {count} af {count + unmatched.length}{" "}
              {count + unmatched.length === 1
                ? "ukategoriseret postering"
                : "ukategoriserede posteringer"}
            </b>
            <small>
              Kun valgte posteringer ændres på tværs af alle datoer og konti.
            </small>
            {unmatched.length > 0 && (
              <button
                className="plain more"
                disabled={busy}
                onClick={() => showMissing(unmatched)}
              >
                Vis {unmatched.length} uden forslag <ArrowRight size={16} />
              </button>
            )}
          </div>
          <div className="section">
            <b aria-live="polite">
              {selected.size} af {count} forslag valgt
            </b>
            <button
              className="plain"
              disabled={busy}
              onClick={() => toggle(preview.rows, selected.size !== count)}
            >
              {selected.size === count ? "Fravælg alle" : "Vælg alle"}
            </button>
          </div>
          <div className="suggestions">
            {preview.groups.map(([target, rows]) => (
              <SuggestionGroup
                key={target}
                book={{ ...book, labels: preview.before }}
                {...{ target, rows, selected, toggle, busy }}
              />
            ))}
          </div>
        </>
      )}
      <div className="manageButtons">
        <button disabled={busy} onClick={close}>
          {count ? "Annuller" : "Luk"}
        </button>
        {error ? (
          <button
            onClick={() => {
              setError("");
              setAttempt(attempt + 1);
            }}
          >
            Hent forslag igen
          </button>
        ) : !count && unmatched?.length ? (
          <button className="dark" onClick={() => showMissing()}>
            Vis ukategoriserede
          </button>
        ) : (
          count > 0 && (
            <button
              className="dark"
              disabled={busy || !selected.size}
              onClick={confirm}
            >
              {busy ? "Gemmer…" : "Bekræft valg"}
            </button>
          )
        )}
      </div>
    </Dialog>
  );
}
