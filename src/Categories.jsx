import { useState } from "react";
import {
  Pencil,
  Plus,
  Trash2,
  Sparkles,
  Target,
  ListFilter,
  ArrowRight,
} from "lucide-react";
import { api, Dialog, shortDate, money } from "./shared";
import { periodLabel } from "./periods";
import { GoalFields, goalAmount, goalInput } from "./Goals";
import { parseGoal } from "./goalData";
import {
  CategoryBadge,
  CategoryIcon,
  CategoryPicker,
  CategoryFields,
  categoryStyle,
  suggestStyle,
} from "./Category";

const kinds = {
  contains: "indeholder",
  exact: "er præcis",
  prefix: "starter med",
  suffix: "slutter med",
};
const scopes = {
  future: "Kun fremtidige importer",
  uncategorized: "Også ukategoriserede posteringer",
  all: "Også tidligere posteringer med match",
};
const describe = (r) =>
  "Beskrivelsen " + kinds[r.kind] + " “" + r.pattern + "”";
const isDefault = (book, key) => Object.hasOwn(book.defaults, key);

function RuleActions({ item, edit, remove }) {
  return (
    <div className="rowTools">
      <button
        className="plain square"
        title={"Redigér " + item}
        aria-label={"Redigér " + item}
        onClick={edit}
      >
        <Pencil size={17} />
      </button>
      {remove && (
        <button
          className="plain square"
          title={"Slet " + item}
          aria-label={"Slet " + item}
          onClick={remove}
        >
          <Trash2 size={17} />
        </button>
      )}
    </div>
  );
}
export function Categories({
  book,
  open,
  suggest,
  showMissing,
  openCategory,
  ask,
  showExcluded,
  excludedCount,
}) {
  const [query, setQuery] = useState("");
  const { rules, categories, labels, rows } = book;
  const missing = rows.filter(
    (r) => !r.excluded && r.category === "Uncategorised",
  ).length;
  const example = categories.find((k) => labels[k].toLowerCase() === "kæledyr");
  const counts = new Map();
  for (const r of rows)
    counts.set(r.category, (counts.get(r.category) || 0) + 1);
  const ownFirst = [...categories].sort(
    (a, b) =>
      Number(isDefault(book, a)) - Number(isDefault(book, b)) ||
      labels[a].localeCompare(labels[b], "da"),
  );
  return (
    <div className="organize">
      <section className="panel rulePanel">
        {missing > 0 && (
          <div className="ruleExample">
            <h2>
              {missing}{" "}
              {missing === 1 ? "postering mangler" : "posteringer mangler"} en
              kategori
            </h2>
            <p>
              Fjord foreslår kun en kategori, når en postering matcher en af
              jeres kategoriregler eller et kendt butiksnavn.
            </p>
            <div className="section">
              <button className="dark" onClick={suggest}>
                Se kategoriforslag <ArrowRight size={16} />
              </button>
              <button className="plain more" onClick={() => showMissing()}>
                Vis alle ukategoriserede
              </button>
            </div>
          </div>
        )}
        <div className="section">
          <h2>Automatiske regler</h2>
          <button className="dark" onClick={() => open({ action: "rule" })}>
            <Plus size={17} />
            Ny regel
          </button>
        </div>
        <p>
          Brug teksten i beskrivelsen til at tildele en kategori eller udelade
          posteringen fra udgifterne.
        </p>
        {rules.length === 0 ? (
          <div className="ruleExample">
            <ListFilter size={24} />
            <h3>Eksempel på en regel</h3>
            <p>
              Hvis beskrivelsen indeholder <b>“Dyrlæge”</b>, får posteringen
              kategorien <b>Kæledyr</b>.
            </p>
            <button
              onClick={() =>
                open({
                  action: "rule",
                  ...(example ? { category: example } : { name: "Kæledyr" }),
                  pattern: "Dyrlæge",
                })
              }
            >
              Tilpas eksemplet <ArrowRight size={16} />
            </button>
          </div>
        ) : (
          <>
            {rules.map((r) => (
              <div className="manageRow" key={r.id}>
                <div>
                  <b>{describe(r)}</b>
                  <small>
                    →{" "}
                    {r.exclude ? (
                      "Udelad fra udgifter"
                    ) : (
                      <CategoryBadge book={book} name={r.category} />
                    )}
                  </small>
                </div>
                <RuleActions
                  item={"regel for " + r.pattern}
                  edit={() =>
                    open({
                      action: "rule",
                      rule_id: r.id,
                      category: r.category,
                      exclude: r.exclude,
                      pattern: r.pattern,
                      kind: r.kind,
                    })
                  }
                  remove={() => open({ action: "delete_rule", rule_id: r.id })}
                />
              </div>
            ))}
            <button
              className="block"
              onClick={() =>
                open({ action: "apply_all", scope: "uncategorized" })
              }
            >
              Anvend regler på tidligere posteringer
            </button>
          </>
        )}
        <p>
          <small>
            Egne regler går foran Fjords indbyggede regler. Præcise match vinder
            først, derefter den længste tekst og til sidst den nyeste regel.
            Store og små bogstaver behandles ens.
          </small>
        </p>
        {book.llm.configured && (
          <button className="plain more" onClick={ask}>
            <Sparkles size={17} />
            Få hjælp fra Fjord
          </button>
        )}
      </section>
      <section className="panel catalog">
        <div className="section">
          <h2>Kategorier</h2>
          <button onClick={() => open({ action: "category" })}>
            <Plus size={17} />
            Ny kategori
          </button>
        </div>
        <div className="omittedPanel">
          <b>Udelad fra udgifter</b>
          <small>
            Udlæg og andre udeladte posteringer beholder deres kategori.
          </small>
          <button
            className="plain more"
            disabled={!excludedCount}
            onClick={showExcluded}
          >
            Vis alle udeladte ({excludedCount}) <ArrowRight size={16} />
          </button>
        </div>
        <p>
          Sæt et valgfrit mål pr. måned, og følg forbruget i Overblik. Antal
          posteringer omfatter alle datoer, også udeladte.
        </p>
        <button
          className="goalSuggestions"
          onClick={() => open({ action: "goals" })}
        >
          <Sparkles size={16} />
          {book.llm.configured
            ? "Foreslå mål for alle kategorier"
            : "Gennemgå månedlige mål"}
        </button>
        <input
          type="search"
          aria-label="Søg i kategorier"
          placeholder="Søg i kategorier"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {ownFirst
          .filter((key) =>
            labels[key].toLowerCase().includes(query.trim().toLowerCase()),
          )
          .map((key) => (
            <div className="manageRow" key={key}>
              <button
                className="plain categoryLink"
                onClick={() => openCategory(key)}
                aria-label={"Vis posteringer for " + labels[key]}
              >
                <CategoryIcon appearance={categoryStyle(book, key)} />
                <span>
                  <b>
                    {labels[key]} <ArrowRight size={14} />
                  </b>
                  <small>
                    {isDefault(book, key) ? "Standard" : "Egen kategori"} ·{" "}
                    {counts.get(key) || 0}{" "}
                    {counts.get(key) === 1 ? "postering" : "posteringer"}
                  </small>
                  {Object.hasOwn(book.goals, key) && (
                    <small className="savedGoal">
                      Mål · {goalAmount(book.goals[key])} pr. måned
                    </small>
                  )}
                </span>
              </button>
              {key !== "Uncategorised" && (
                <button
                  className="plain goalButton"
                  aria-label={
                    (Object.hasOwn(book.goals, key)
                      ? "Redigér mål for "
                      : "Sæt mål for ") + labels[key]
                  }
                  onClick={() => open({ action: "goal", category: key })}
                >
                  <Target size={17} />
                  {Object.hasOwn(book.goals, key) ? "Ret mål" : "Sæt mål"}
                </button>
              )}
              {key !== "Uncategorised" && (
                <RuleActions
                  item={labels[key]}
                  edit={() =>
                    open({
                      action: "category",
                      category: key,
                      name: labels[key],
                    })
                  }
                  remove={
                    !isDefault(book, key)
                      ? () =>
                          open({
                            action: "delete_category",
                            category: key,
                            replacement: "Uncategorised",
                          })
                      : null
                  }
                />
              )}
            </div>
          ))}
        {!categories.some((key) =>
          labels[key].toLowerCase().includes(query.trim().toLowerCase()),
        ) && <p>Ingen kategorier fundet.</p>}
      </section>
    </div>
  );
}

function title(plan) {
  switch (plan.action) {
    case "goal":
      return "Månedligt mål";
    case "category":
      return plan.category ? "Redigér kategori" : "Ny kategori";
    case "delete_category":
      return "Slet kategori";
    case "delete_rule":
      return "Slet regel";
    case "assign":
      return "Kategorisér posteringer";
    case "apply_all":
      return "Anvend alle regler";
    case "rule":
      return plan.rule_id ? "Redigér regel" : "Ny regel";
  }
}
export function describePlan(p, book) {
  const label = book.labels[p.category] || p.category;
  const old = book.rules.find((r) => r.id === p.rule_id);
  switch (p.action) {
    case "goals":
      return "Månedlige mål for " + p.items.length + " kategorier";
    case "goal":
      return p.goal_cents == null
        ? `Fjern det månedlige mål for “${label}”`
        : `Sæt målet for “${label}” til ${goalAmount(p.goal_cents)} pr. måned`;
    case "suggest":
      return "Kategorisér valgte posteringer";
    case "category":
      if (p.category && p.name === label)
        return "Opdatér udseendet af “" + label + "”";
      return p.category
        ? "Omdøb “" + label + "” til “" + p.name + "”"
        : "Opret kategorien “" + p.name + "”";
    case "delete_category":
      return (
        "Slet “" +
        label +
        "” og flyt posteringer og regler til “" +
        book.labels[p.replacement] +
        "”"
      );
    case "delete_rule":
      return "Slet reglen for “" + (old?.pattern ?? "ukendt tekst") + "”";
    case "apply_all":
      return (
        "Anvend alle regler på " +
        (p.scope === "all"
          ? "alle tidligere match"
          : "ukategoriserede posteringer")
      );
    case "assign":
      return (
        [
          periodLabel(p),
          p.pattern && describe(p),
          p.source_category && "Fra “" + book.labels[p.source_category] + "”",
        ]
          .filter(Boolean)
          .join(" · ") +
        " → " +
        (p.name || label) +
        " · Kun denne gang"
      );
    case "rule":
      return (
        describe(p) +
        " → " +
        (p.exclude ? "Udelad fra udgifter" : p.name || label) +
        " · " +
        scopes[p.scope || "future"]
      );
  }
}

function Impact({ summary, plan, book }) {
  const [limit, setLimit] = useState(40);
  const { rows, before, after, affected_rules, matches } = summary;
  const target =
    plan.action === "delete_category" ? plan.replacement : plan.category;
  const appearance =
    plan.style ??
    (target && !plan.exclude ? categoryStyle(book, target) : null);
  return (
    <div className="impact">
      <p className="planDescription">
        {appearance && <CategoryIcon appearance={appearance} />}
        {describePlan(plan, book)}
      </p>
      {summary.previous_goal != null && plan.action === "goal" && (
        <p>Nuværende mål · {goalAmount(summary.previous_goal)} pr. måned</p>
      )}
      {summary.previous_goal != null && plan.action === "delete_category" && (
        <p>
          Kategoriens månedlige mål på {goalAmount(summary.previous_goal)}{" "}
          slettes også.
        </p>
      )}
      {(plan.exclude || rows.some((r) => r.exclude)) && (
        <p>
          Udeladte posteringer beholder deres kategori og tæller ikke med i
          udgifterne.
        </p>
      )}
      {plan.name && ["rule", "assign"].includes(plan.action) && (
        <p>Kategorien “{plan.name}” oprettes samtidig.</p>
      )}
      {plan.action === "rule" && (
        <small>
          Reglen passer bedst på {matches} eksisterende{" "}
          {matches === 1 ? "postering" : "posteringer"}.
        </small>
      )}
      {plan.action !== "goal" && (
        <h3>
          {rows.length === 1
            ? "1 postering ændres"
            : rows.length + " posteringer ændres"}
        </h3>
      )}
      {affected_rules > 0 && <p>Berørte regler · {affected_rules}</p>}
      {rows.length > 0 && (
        <>
          <small>
            {plan.action === "assign"
              ? "Kun de viste posteringer ændres. Regler og fremtidige importer påvirkes ikke."
              : "Alle datoer er med. Beløb og særskilte fravalg bevares."}
          </small>
          <div className="preview">
            {rows.slice(0, limit).map((r) => (
              <div key={r.id}>
                <span>
                  {r.merchant}
                  <small>
                    {shortDate(r.day)}
                    {r.excluded ? " · Udeladt" : ""}
                  </small>
                  <small className="categoryMove">
                    <CategoryBadge book={book} name={r.category}>
                      {before[r.category]}
                    </CategoryBadge>
                    →
                    {r.exclude ? (
                      "Udelad fra udgifter"
                    ) : (
                      <CategoryBadge
                        book={book}
                        name={r.target}
                        appearance={plan.style}
                      >
                        {after[r.target]}
                      </CategoryBadge>
                    )}
                  </small>
                </span>
                <b>{money(r.cents, true)}</b>
              </div>
            ))}
            {limit < rows.length && (
              <button className="block" onClick={() => setLimit(limit + 100)}>
                Vis flere
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export function ManageDialog({ initial, book, close, complete, ask }) {
  const goal = initial.action === "goal";
  const savedGoal = Object.hasOwn(book.goals, initial.category)
    ? book.goals[initial.category]
    : null;
  const [goalText, setGoalText] = useState(() =>
    goalInput(initial.goal_cents ?? savedGoal),
  );
  const [plan, setPlan] = useState({
    category: "",
    pattern: "",
    exclude: false,
    name: "",
    kind: "contains",
    scope: "future",
    ...initial,
    replacement: initial.replacement || "Uncategorised",
  });
  const [create, setCreate] = useState(!!initial.name);
  const [preview, setPreview] = useState();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const patch = (values) => {
    setPlan({ ...plan, ...values });
    setError("");
  };
  const old = book.rules.find((r) => r.id === plan.rule_id);
  const rule = plan.action === "rule";
  const assign = plan.action === "assign";
  const editingCategory =
    plan.action === "category" || ((rule || assign) && create);
  const style = editingCategory
    ? (plan.style ??
      (plan.category
        ? categoryStyle(book, plan.category)
        : suggestStyle(book, plan.name)))
    : null;
  const change = goal
    ? {
        action: "goal",
        category: plan.category,
        goal_cents: parseGoal(goalText),
      }
    : { ...plan, style };
  const applyAll = plan.action === "apply_all";
  const invalid =
    (goal &&
      (Number.isNaN(change.goal_cents) || change.goal_cents === savedGoal)) ||
    (rule && !plan.pattern.trim()) ||
    (assign &&
      (!plan.start ||
        !plan.end ||
        plan.start > plan.end ||
        (!plan.pattern.trim() && !plan.source_category))) ||
    ((rule || assign) && !plan.exclude && !create && !plan.category) ||
    (editingCategory && !plan.name.trim()) ||
    (plan.rule_id && !old);
  async function submit() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (preview) {
        const result = await api("categories/confirm", {
          plan: change,
          token: preview.token,
        });
        await complete(result.count, change);
      } else setPreview(await api("categories/preview", change));
    } catch (e) {
      setError(e.message);
      setPreview(null);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={preview ? "Gennemgå ændringer" : title(plan)}
      close={() => !busy && close()}
      variant="manageDialog"
    >
      {old && (
        <div className="oldRule">
          <small>Nuværende regel</small>
          {describe(old)} →{" "}
          {old.exclude ? (
            "Udelad fra udgifter"
          ) : (
            <CategoryBadge book={book} name={old.category} />
          )}
        </div>
      )}
      {preview ? (
        <Impact summary={preview} plan={change} book={book} />
      ) : (
        <>
          {goal && (
            <GoalFields
              book={book}
              category={plan.category}
              value={goalText}
              onChange={setGoalText}
              invalid={Number.isNaN(change.goal_cents)}
              ask={ask}
            />
          )}
          {assign && (
            <>
              <p>
                Vælg medregnede posteringer med en søgetekst, en nuværende
                kategori eller begge dele. Der oprettes ingen regel.
              </p>
              <div className="dates">
                <label>
                  Fra
                  <input
                    type="date"
                    value={plan.start}
                    onChange={(e) => patch({ start: e.target.value })}
                  />
                </label>
                <label>
                  Til og med
                  <input
                    type="date"
                    value={plan.end}
                    onChange={(e) => patch({ end: e.target.value })}
                  />
                </label>
              </div>
              <div className="categoryField">
                Nuværende kategori
                <CategoryPicker
                  book={book}
                  label="Nuværende kategori"
                  all
                  value={plan.source_category}
                  onChange={(source_category) => patch({ source_category })}
                />
              </div>
            </>
          )}
          {(rule || assign) && (
            <>
              <label>
                Beskrivelsen
                <select
                  value={plan.kind}
                  onChange={(e) => patch({ kind: e.target.value })}
                >
                  {Object.entries(kinds).map(([v, k]) => (
                    <option key={v} value={v}>
                      {k}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Søgetekst
                <input
                  maxLength={500}
                  placeholder="Fx Dyrlæge"
                  value={plan.pattern}
                  onChange={(e) => patch({ pattern: e.target.value })}
                />
              </label>
              {rule && (
                <label>
                  Handling
                  <select
                    value={plan.exclude ? "exclude" : "assign"}
                    onChange={(e) => {
                      setCreate(false);
                      patch({
                        exclude: e.target.value === "exclude",
                        style: null,
                        category: "",
                        name: "",
                      });
                    }}
                  >
                    <option value="assign">Tildel kategori</option>
                    <option value="exclude">Udelad fra udgifter</option>
                  </select>
                </label>
              )}
              {plan.exclude ? (
                <small>
                  Brug dette til fx udlæg. Posteringerne beholder deres
                  kategori.
                </small>
              ) : (
                <div className="categoryField">
                  {assign ? "Ny kategori" : "Kategori"}
                  <CategoryPicker
                    book={book}
                    value={plan.category}
                    creating={create}
                    onChange={(category) => {
                      setCreate(false);
                      patch({ category, name: "", style: null });
                    }}
                    onCreate={(name) => {
                      setCreate(true);
                      patch({ category: "", name, style: null });
                    }}
                  />
                </div>
              )}
            </>
          )}
          {plan.action === "category" && plan.category && (
            <p>Nuværende navn · {book.labels[plan.category]}</p>
          )}
          {editingCategory && (
            <CategoryFields name={plan.name} style={style} patch={patch} />
          )}
          {plan.action === "delete_category" && (
            <>
              <p>
                Når I sletter “{book.labels[plan.category]}”, flyttes alle
                tilhørende posteringer og regler.
              </p>
              <div className="categoryField">
                Flyt til
                <CategoryPicker
                  book={book}
                  label="Flyt til"
                  value={plan.replacement}
                  omit={plan.category}
                  onChange={(replacement) => patch({ replacement })}
                />
              </div>
            </>
          )}
          {plan.action === "delete_rule" && (
            <p>
              Reglen fjernes fra fremtidige importer. Tidligere kategorier og
              udeladelser bevares.
            </p>
          )}
          {(rule || applyAll) && (
            <>
              <label>
                Anvend på
                <select
                  value={plan.scope}
                  onChange={(e) => patch({ scope: e.target.value })}
                >
                  {Object.entries(scopes)
                    .filter(([v]) => !applyAll || v !== "future")
                    .map(([v, k]) => (
                      <option key={v} value={v}>
                        {applyAll ? k.replace("Også ", "") : k}
                      </option>
                    ))}
                </select>
              </label>
              <small>
                {plan.scope === "future"
                  ? "Eksisterende posteringer beholder deres kategori."
                  : "Alle datoer og konti er med, også udeladte poster."}{" "}
                {plan.scope === "all" &&
                  !plan.exclude &&
                  "Manuelle kategorier kan blive overskrevet."}
              </small>
            </>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="manageButtons">
        <button
          disabled={busy}
          onClick={() => (preview ? setPreview(null) : close())}
        >
          {preview ? "Tilbage" : "Annuller"}
        </button>
        <button className="dark" disabled={busy || !!invalid} onClick={submit}>
          {busy ? "Vent…" : preview ? "Bekræft ændringer" : "Se ændringer"}
        </button>
      </div>
    </Dialog>
  );
}
