import { Investments } from "./Investments";
import { Savings } from "./Savings";
import { Categories, ManageDialog, describePlan } from "./Categories";
import { Suggestions } from "./Suggestions";
import { GoalSuggestions } from "./GoalSuggestions";
import { Settings } from "./Settings";
import { PeriodPicker } from "./PeriodPicker";
import { calendarPeriod, periodLabel, wholePeriod } from "./periods";
import { useEffect, useMemo, useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import { Upload, Search } from "lucide-react";
import "@fontsource-variable/inter";
import "@fontsource-variable/source-serif-4";
import "./styles.css";
import { Logo, api, shortDate } from "./shared";
import { CategoryFilter, filterCaption } from "./CategoryFilter";
import { Transactions } from "./Transactions";
import { reportParams } from "./insights";
import { Overview } from "./Overview";
import { Edit, ImportList, UploadDialog, Chat } from "./Actions";
import { ChatDock } from "./ChatDock";

function savedCategoryMessage({ name, category }, book) {
  if (!category) return `Kategorien “${name}” er oprettet.`;
  const previous = book.labels[category];
  if (name !== previous) return `“${previous}” er omdøbt til “${name}”.`;
  return `Udseendet af “${name}” er opdateret.`;
}

const defaultFilters = {
  search: "",
  categories: [],
  status: "Medregnet",
  batch: "",
};
const bankResult = location.hash.startsWith("#bank-")
  ? location.hash.slice(6)
  : "";
if (bankResult) history.replaceState(null, "", location.pathname);

function App() {
  const [book, setBook] = useState(),
    [tab, setTab] = useState(bankResult ? "Indstillinger" : "Overblik"),
    [dialog, setDialog] = useState(null),
    [filters, setFilters] = useState(defaultFilters),
    [note, setNote] = useState("");
  const [messages, setMessages] = useState([]),
    [draft, setDraft] = useState(""),
    [busy, setBusy] = useState(false),
    [chatError, setChatError] = useState("");
  const [chatOpen, setChatOpen] = useState(false);
  const [fail, setFail] = useState("");
  const revision = useRef(0);
  const chatRevision = useRef(0);
  function clearChat() {
    chatRevision.current += 1;
    setMessages([]);
    setDraft("");
    setChatError("");
    setBusy(false);
  }
  async function refresh(
    result,
    selected = book?.period ?? calendarPeriod("month"),
    comparison = book?.comparison ?? "history",
    categories = book?.report.category_filter ?? [],
  ) {
    const id = ++revision.current;
    const params = new URLSearchParams(reportParams(selected, comparison));
    for (const key of categories) params.append("category", key);
    const next = await api("book?" + params);
    if (id !== revision.current) return;
    if (selected.kind === "all") {
      const updated = wholePeriod(next.rows);
      if (updated.start !== selected.start || updated.end !== selected.end)
        return refresh(result, updated, comparison, categories);
    }
    if (
      book &&
      (book.llm.base_url !== next.llm.base_url ||
        book.llm.model !== next.llm.model)
    ) {
      clearChat();
    }
    next.period = selected;
    next.comparison = comparison;
    setBook(next);
    setFail("");
    if (result) {
      setNote(
        result.enriched
          ? result.added +
              " nye poster · " +
              result.enriched +
              " poster opdateret"
          : result.can_save && !result.added
            ? "Kontoudtog importeret uden nye udgifter"
            : result.added +
              " posteringer importeret · " +
              result.duplicates +
              " dubletter sprunget over",
      );
      go(result.source === "Nordnet" ? "Investeringer" : "Filer");
    }
  }
  useEffect(() => {
    refresh().catch((e) => setFail(e.message));
  }, []);
  useEffect(() => {
    if (note) {
      const t = setTimeout(() => setNote(""), 4500);
      return () => clearTimeout(t);
    }
  }, [note]);
  function go(t, patch = {}) {
    setTab(t);
    setFilters({ ...defaultFilters, ...patch });
    setDialog(null);
    window.scrollTo(0, 0);
  }
  const hasBook = !!book;
  useEffect(() => {
    if (!hasBook || dialog) return;
    const reload = () => {
      if (!document.hidden) refresh().catch(() => {});
    };
    document.addEventListener("visibilitychange", reload);
    return () => document.removeEventListener("visibilitychange", reload);
  }, [hasBook, dialog, book?.period, book?.llm, book?.report.category_filter]);
  const overviewBook = useMemo(() => {
    if (!book?.report.category_filter) return book;
    const keys = new Set(book.report.category_filter);
    return { ...book, rows: book.rows.filter((row) => keys.has(row.category)) };
  }, [book]);
  if (fail)
    return (
      <div className="splash">
        <div>
          <p>{fail}</p>
          <button onClick={() => location.reload()}>Genindlæs</button>
        </div>
      </div>
    );
  if (book === undefined)
    return (
      <div className="splash">
        <Logo />
      </div>
    );

  const { period, report } = book;
  const organize = tab === "Kategorier";
  const settings = tab === "Indstillinger";
  const overview = tab === "Overblik" && !!book.rows.length;
  const transactions =
    tab === "Posteringer" &&
    (book.rows.length > 0 || filters.categories.length > 0);
  const chatCategories = overview
    ? report.category_filter
    : transactions && filters.categories.length
      ? filters.categories
      : undefined;
  const rows = (overview ? overviewBook : book).rows.filter(
    (r) =>
      r.day >= period.start &&
      r.day <= report.end &&
      (!filters.batch || r.batch === +filters.batch) &&
      (!filters.withoutSuggestions || filters.withoutSuggestions.has(r.id)) &&
      (!filters.categories.length || filters.categories.includes(r.category)) &&
      (filters.status === "Alle poster" ||
        (filters.status === "Udeladt") === Boolean(r.excluded)) &&
      r.merchant.toLowerCase().includes(filters.search.toLowerCase().trim()),
  );
  const excludedCount = book.rows.filter((r) => r.excluded).length;
  async function openAllDates(patch) {
    try {
      if (period.kind !== "all") await refresh(null, wholePeriod(book.rows));
      go("Posteringer", patch);
    } catch (e) {
      setNote(e.message);
    }
  }
  const showExcluded = () => openAllDates({ status: "Udeladt" });
  const showMissing = (ids) =>
    openAllDates({
      categories: ["Uncategorised"],
      withoutSuggestions: ids && new Set(ids),
    });
  const setFilter = (patch) => setFilters((f) => ({ ...f, ...patch }));
  async function changePeriod(next, comparison, categories) {
    try {
      await refresh(null, next, comparison, categories);
    } catch (e) {
      setNote(e.message);
      return;
    }
  }
  const close = () => setDialog(null);
  const upload = () => setDialog("import");
  function openChat() {
    if (!book.llm.configured) return go("Indstillinger");
    setChatOpen(true);
  }
  function ask(question) {
    if (!book.llm.configured) return go("Indstillinger");
    close();
    openChat();
    send(question);
  }
  async function savePlan(count, savedPlan) {
    const summary = describePlan(savedPlan, book);
    await refresh();
    const text =
      savedPlan.action === "goals"
        ? count + " mål gemt"
        : count
          ? "Gemt · " +
            count +
            (count === 1 ? " postering ændret" : " posteringer ændret")
          : "Gemt";
    if (dialog.chat) {
      const content =
        savedPlan.action === "goals"
          ? text
          : savedPlan.action === "category"
            ? savedCategoryMessage(savedPlan, book)
            : text + ". " + summary;
      setMessages((old) => [
        ...(old.at(-1)?.proposal === dialog.plan ? old.slice(0, -1) : old),
        { role: "assistant", content, saved: true },
      ]);
      close();
    } else {
      setNote(text);
      close();
    }
  }
  async function send(content) {
    if (!book.llm.configured) return go("Indstillinger");
    if (busy || !content.trim()) return;
    const request = ++chatRevision.current;
    const next = [...messages, { role: "user", content: content.trim() }];
    setMessages(next);
    setDraft("");
    setChatError("");
    setBusy(true);
    try {
      const res = await api("chat", {
        start: report.start,
        end: report.end,
        previous_start: report.previous_start,
        previous_end: report.previous_end,
        baseline: report.baseline?.mode,
        category_filter: chatCategories,
        base_url: book.llm.base_url,
        model: book.llm.model,
        messages: next.slice(-11).map(({ role, content, summary }) => ({
          role,
          content: summary ? content + " " + summary : content,
        })),
      });
      if (request !== chatRevision.current) return;
      setMessages((old) =>
        old === next
          ? [
              ...next,
              {
                role: "assistant",
                content: res.answer.slice(0, 6000),
                proposal: res.proposal,
                summary: res.proposal ? describePlan(res.proposal, book) : null,
              },
            ]
          : old,
      );
    } catch (e) {
      if (request === chatRevision.current) {
        setChatError(e.message);
        setDraft(content);
      }
    } finally {
      if (request === chatRevision.current) setBusy(false);
    }
  }
  const table = (
    <Transactions
      {...{ rows, book }}
      scope={JSON.stringify([period.start, report.end, filters])}
      omitted={!overview && filters.status === "Udeladt"}
      recent={overview}
      more={() =>
        go("Posteringer", { categories: report.category_filter ?? [] })
      }
      edit={setDialog}
    />
  );
  return (
    <>
      <header>
        <div className="shell top">
          <button
            className="plain"
            aria-label="Fjord – overblik"
            onClick={() => go("Overblik")}
          >
            <Logo />
          </button>
          <nav className={book.investments.length ? "withInvestments" : ""}>
            {[
              "Overblik",
              "Posteringer",
              "Kategorier",
              "Opsparing",
              ...(book.investments.length ? ["Investeringer"] : []),
              "Filer",
              "Indstillinger",
            ].map((t) => (
              <button
                className={"plain " + (t === tab ? "active" : "")}
                key={t}
                onClick={() => go(t)}
              >
                {t}
              </button>
            ))}
          </nav>
          <div className="actions">
            <button className="dark" onClick={upload}>
              <Upload size={18} />
              Importér
            </button>
          </div>
        </div>
      </header>
      <main className="shell">
        {tab !== "Investeringer" && tab !== "Opsparing" && (
          <div className="heading">
            <h1>
              {organize
                ? "Kategorier og regler"
                : settings
                  ? "Indstillinger"
                  : overview
                    ? "Overblik over udgifter"
                    : transactions
                      ? "Posteringer"
                      : "Filer"}
            </h1>
            {overview && (
              <CategoryFilter
                book={book}
                selected={report.category_filter}
                change={(keys) => changePeriod(period, book.comparison, keys)}
              />
            )}
            {(transactions || overview) && (
              <PeriodPicker
                period={period}
                rows={book.rows}
                change={changePeriod}
              />
            )}
          </div>
        )}
        {!settings &&
          Object.entries(book.banks ?? {}).map(
            ([id, bank]) =>
              (bank.renew || bank.error) && (
                <button
                  key={id}
                  className="block bankWarning"
                  onClick={() => go("Indstillinger")}
                >
                  {bank.renew ? "Forny adgangen til" : "Tjek forbindelsen til"}{" "}
                  {bank.name} i Indstillinger
                </button>
              ),
          )}
        {tab === "Opsparing" ? (
          <Savings {...{ book, refresh, upload }} />
        ) : tab === "Investeringer" ? (
          <Investments
            key={filters.batch || book.investment_imports[0]?.id}
            rows={book.investments}
            aliases={book.investment_aliases}
            refresh={refresh}
            batch={filters.batch}
            clearBatch={() => go("Investeringer")}
          />
        ) : organize ? (
          <Categories
            {...{ showExcluded, excludedCount, showMissing }}
            suggest={() => setDialog("suggest")}
            book={book}
            open={(plan) => setDialog({ plan })}
            openCategory={(category) =>
              openAllDates({ categories: [category], status: "Alle poster" })
            }
            ask={openChat}
          />
        ) : settings ? (
          <Settings
            banks={book.banks}
            imports={book.imports}
            refresh={refresh}
            bankResult={bankResult}
            llm={book.llm}
            saved={(llm) => {
              setBook((prev) => ({ ...prev, llm }));
              clearChat();
              if (!llm.configured) setChatOpen(false);
            }}
          />
        ) : overview ? (
          <Overview
            book={overviewBook}
            {...{ period, report }}
            changeComparison={(comparison) => changePeriod(period, comparison)}
            openCategory={(category) =>
              go("Posteringer", { categories: [category] })
            }
            ask={ask}
            editGoal={(category) =>
              setDialog({ plan: { action: "goal", category } })
            }
          >
            {table}
          </Overview>
        ) : transactions ? (
          <>
            <div className="section omittedAccess">
              <small>
                Udlæg og andre udeladte posteringer tæller ikke med i
                udgifterne.
              </small>
              <button className="plain more" onClick={showExcluded}>
                Vis alle udeladte ({excludedCount})
              </button>
            </div>
            <div className="filters">
              <div>
                <Search size={18} />
                <input
                  aria-label="Søg i posteringer"
                  placeholder="Søg i beskrivelser"
                  value={filters.search}
                  onChange={(e) => setFilter({ search: e.target.value })}
                />
              </div>
              <CategoryFilter
                book={book}
                selected={filters.categories}
                change={(categories) =>
                  setFilter({ categories, withoutSuggestions: null })
                }
              />
              <select
                aria-label="Fil"
                value={filters.batch}
                onChange={(e) => setFilter({ batch: e.target.value })}
              >
                <option value="">Alle filer</option>
                {book.imports.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.account} · {shortDate(i.start)}
                  </option>
                ))}
              </select>
              <select
                aria-label="Status"
                value={filters.status}
                onChange={(e) =>
                  setFilter({
                    status: e.target.value,
                    withoutSuggestions: null,
                  })
                }
              >
                {["Medregnet", "Udeladt", "Alle poster"].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </div>
            {filters.withoutSuggestions && (
              <div className="section omittedAccess">
                <b>Kun posteringer uden kategoriforslag</b>
                <button
                  className="plain more"
                  onClick={() => setFilter({ withoutSuggestions: null })}
                >
                  Fjern filter
                </button>
              </div>
            )}
            {filters.status === "Udeladt" && (
              <small>
                Åbn en postering, og fjern markeringen i “Udelad fra udgifter”
                for at medregne den igen.
              </small>
            )}
            {filters.status === "Alle poster" && (
              <small>Summen omfatter kun medregnede posteringer.</small>
            )}
            {table}
          </>
        ) : (
          <ImportList
            {...{ book, refresh, upload }}
            openBatch={({ id, source }) =>
              source === "Nordnet"
                ? go("Investeringer", { batch: id })
                : openAllDates({ batch: id, status: "Alle poster" })
            }
          />
        )}
      </main>
      {dialog === "import" && <UploadDialog {...{ book, refresh, close }} />}
      {dialog === "suggest" && (
        <Suggestions
          book={book}
          close={close}
          complete={savePlan}
          showMissing={showMissing}
        />
      )}
      {dialog?.plan?.action === "goals" ? (
        <GoalSuggestions
          initial={dialog.plan}
          book={book}
          close={close}
          complete={savePlan}
        />
      ) : (
        dialog?.plan && (
          <ManageDialog
            initial={dialog.plan}
            ask={busy ? null : ask}
            book={book}
            close={close}
            complete={savePlan}
          />
        )
      )}
      <ChatDock
        open={chatOpen && book.llm.configured}
        onOpen={openChat}
        onMinimize={() => setChatOpen(false)}
        onNewChat={clearChat}
      >
        <Chat
          review={(plan) => setDialog({ plan, chat: true })}
          llm={book.llm}
          periodName={
            periodLabel(period) +
            (chatCategories ? " · " + filterCaption(book, chatCategories) : "")
          }
          history={!!report.baseline}
          {...{ messages, send, busy, draft, setDraft }}
          error={chatError}
        />
      </ChatDock>
      {(dialog?.id || dialog?.ids) && (
        <Edit entry={dialog} {...{ book, refresh, close }} />
      )}
      {note && (
        <div className="toast" role="status">
          {note}
        </div>
      )}
    </>
  );
}
createRoot(document.getElementById("root")).render(<App />);
