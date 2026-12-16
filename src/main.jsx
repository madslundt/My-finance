import { Categories, ManageDialog, describePlan } from "./Categories";
import { Settings } from "./Settings";
import { PeriodPicker } from "./PeriodPicker";
import {
  calendarPeriod,
  periodParams,
  periodLabel,
  wholePeriod,
} from "./periods";
import { useEffect, useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import { Sparkles, Upload, Search } from "lucide-react";
import "@fontsource-variable/inter";
import "@fontsource-variable/source-serif-4";
import "./styles.css";
import {
  Logo,
  More,
  api,
  money,
  shortDate,
  da,
  CategoryIcon,
  palette,
  sum,
} from "./shared";
import { Overview } from "./Overview";
import { Edit, ImportList, UploadDialog, Chat } from "./Actions";

function Transactions({ omitted, labels, rows, recent, more, edit, report }) {
  const [limit, setLimit] = useState(60);
  const colors = Object.keys(report?.categories || {});
  return (
    <section className="panel transactions">
      <div className="section">
        <h2>
          {recent
            ? "Seneste posteringer"
            : rows.length +
              (omitted
                ? rows.length === 1
                  ? " udeladt postering"
                  : " udeladte posteringer"
                : rows.length === 1
                  ? " postering"
                  : " posteringer")}
        </h2>
        {recent ? (
          <More onClick={more} />
        ) : omitted ? null : (
          <b>{money(sum(rows.filter((r) => !r.excluded)), true)}</b>
        )}
      </div>
      <div className="tr thead">
        <span>Beskrivelse</span>
        <span>Kategori</span>
        <span>Dato</span>
        <span>Beløb</span>
      </div>
      {rows.slice(0, recent ? 5 : limit).map((r) => {
        const color =
          palette[colors.indexOf(r.category) % palette.length] || "#bbbecb";
        return (
          <button
            key={r.id}
            className={"plain tr " + (r.excluded ? "excluded" : "")}
            onClick={() => edit(r)}
          >
            <span>
              <CategoryIcon name={r.category} />
              <span className="name">
                {r.merchant.split(",")[0].trim()}
                {!recent && (
                  <small>
                    {r.account}
                    {r.excluded ? " · Udeladt · " + da(r.excluded) : ""}
                  </small>
                )}
              </span>
            </span>
            <span>
              <span className="tag" style={{ background: color + "36" }}>
                {labels[r.category]}
              </span>
            </span>
            <span>{shortDate(r.day)}</span>
            <b className={r.cents < 0 ? "refund" : ""}>
              {r.cents < 0 ? "+" : "−"}
              {money(Math.abs(r.cents), !recent || r.cents % 100 !== 0)}
            </b>
          </button>
        );
      })}
      {!rows.length && <p>Ingen posteringer matcher dine filtre.</p>}
      {!recent && limit < rows.length && (
        <button className="block" onClick={() => setLimit(limit + 60)}>
          Vis flere
        </button>
      )}
    </section>
  );
}

const defaultFilters = {
  search: "",
  category: "",
  status: "Medregnet",
  batch: "",
};
function App() {
  const [book, setBook] = useState(),
    [tab, setTab] = useState("Overblik"),
    [dialog, setDialog] = useState(null),
    [filters, setFilters] = useState(defaultFilters),
    [note, setNote] = useState("");
  const [messages, setMessages] = useState([]),
    [draft, setDraft] = useState(""),
    [busy, setBusy] = useState(false),
    [chatError, setChatError] = useState("");
  const [manageChat, setManageChat] = useState(false);
  const [fail, setFail] = useState("");
  const revision = useRef(0);
  async function refresh(
    result,
    selected = book?.period ?? calendarPeriod("month"),
  ) {
    const id = ++revision.current;
    const next = await api(
      "book?" + new URLSearchParams(periodParams(selected)),
    );
    if (id !== revision.current) return;
    if (selected.kind === "all") {
      const updated = wholePeriod(next.rows);
      if (updated.start !== selected.start || updated.end !== selected.end)
        return refresh(result, updated);
    }
    if (
      book &&
      (book.llm.base_url !== next.llm.base_url ||
        book.llm.model !== next.llm.model)
    ) {
      setMessages([]);
      setDraft("");
      setChatError("");
    }
    next.period = selected;
    setBook(next);
    setFail("");
    if (result) {
      setNote(
        result.added +
          " posteringer importeret · " +
          result.duplicates +
          " dubletter sprunget over",
      );
      go("Filer");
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
  }, [hasBook, dialog, book?.period, book?.llm]);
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
  const transactions = tab === "Posteringer" && !!book.rows.length;
  const rows = book.rows.filter(
    (r) =>
      r.day >= period.start &&
      r.day <= period.end &&
      (!filters.batch || r.batch === +filters.batch) &&
      (!filters.category || r.category === filters.category) &&
      (filters.status === "Alle poster" ||
        (filters.status === "Udeladt") === Boolean(r.excluded)) &&
      r.merchant.toLowerCase().includes(filters.search.toLowerCase().trim()),
  );
  const excludedCount = book.rows.filter((r) => r.excluded).length;
  async function showExcluded() {
    await changePeriod(wholePeriod(book.rows));
    go("Posteringer", { status: "Udeladt" });
  }
  const setFilter = (patch) => setFilters((f) => ({ ...f, ...patch }));
  async function changePeriod(next) {
    try {
      await refresh(null, next);
    } catch (e) {
      setNote(e.message);
      return;
    }

    setMessages([]);
    setChatError("");
    setDraft("");
  }
  const close = () => setDialog(null);
  const upload = () => setDialog("import");
  function openChat(manage = false) {
    if (!book.llm.configured) return go("Indstillinger");
    setManageChat(manage);
    setDialog("chat");
  }
  async function savePlan(count, savedPlan) {
    const summary = describePlan(savedPlan, book);
    await refresh();
    const text =
      "Gemt · " +
      count +
      (count === 1 ? " postering ændret" : " posteringer ændret");
    if (dialog.chat) {
      setMessages((old) => [
        ...old.slice(0, -1),
        { role: "assistant", content: text + ". " + summary },
      ]);
      setDialog("chat");
    } else {
      setNote(text);
      close();
    }
  }
  async function send(content, manage = manageChat) {
    if (!book.llm.configured) return go("Indstillinger");
    if (busy || !content.trim()) return;
    const next = [...messages, { role: "user", content: content.trim() }];
    setMessages(next);
    setDraft("");
    setChatError("");
    setBusy(true);
    try {
      const res = await api("chat", {
        ...periodParams(period),
        base_url: book.llm.base_url,
        model: book.llm.model,
        manage,
        messages: next.slice(-11).map(({ role, content, proposal }) => ({
          role,
          content: proposal
            ? content + " " + describePlan(proposal, book)
            : content,
        })),
      });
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
      setChatError(e.message);
      setDraft(content);
    } finally {
      setBusy(false);
    }
  }
  const table = (
    <Transactions
      {...{ rows, report }}
      omitted={!overview && filters.status === "Udeladt"}
      labels={book.labels}
      recent={overview}
      more={() => go("Posteringer")}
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
          <nav>
            {[
              "Overblik",
              "Posteringer",
              "Kategorier",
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
            <button aria-label="Spørg Fjord" onClick={() => openChat(organize)}>
              <Sparkles size={18} />
              <span>Spørg Fjord</span>
            </button>
            <button className="dark" onClick={upload}>
              <Upload size={18} />
              Importér
            </button>
          </div>
        </div>
      </header>
      <main className="shell">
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
          {(transactions || overview) && (
            <PeriodPicker
              period={period}
              rows={book.rows}
              change={changePeriod}
            />
          )}
        </div>
        {organize ? (
          <Categories
            {...{ showExcluded, excludedCount }}
            book={book}
            open={(plan) => setDialog({ plan })}
            ask={() => openChat(true)}
          />
        ) : settings ? (
          <Settings
            llm={book.llm}
            saved={(llm) => {
              setBook((prev) => ({ ...prev, llm }));
              setMessages([]);
              setDraft("");
              setChatError("");
            }}
          />
        ) : overview ? (
          <Overview
            {...{ book, period, report }}
            openCategory={(category) => go("Posteringer", { category })}
            ask={(q) => {
              if (!book.llm.configured) return go("Indstillinger");
              openChat(false);
              send(q, false);
            }}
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
              <select
                aria-label="Kategori"
                value={filters.category}
                onChange={(e) => setFilter({ category: e.target.value })}
              >
                <option value="">Alle kategorier</option>
                {book.categories.map((c) => (
                  <option key={c} value={c}>
                    {book.labels[c]}
                  </option>
                ))}
              </select>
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
                onChange={(e) => setFilter({ status: e.target.value })}
              >
                {["Medregnet", "Udeladt", "Alle poster"].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </div>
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
            openBatch={async (batch) => {
              await changePeriod(wholePeriod(book.rows));
              go("Posteringer", { batch, status: "Alle poster" });
            }}
          />
        )}
      </main>
      {dialog === "import" && <UploadDialog {...{ book, refresh, close }} />}
      {dialog?.plan && (
        <ManageDialog
          initial={dialog.plan}
          book={book}
          close={() => (dialog.chat ? setDialog("chat") : close())}
          complete={savePlan}
        />
      )}
      {dialog === "chat" && (
        <Chat
          {...{ manageChat, setManageChat }}
          review={(plan) => setDialog({ plan, chat: true })}
          llm={book.llm}
          periodName={periodLabel(period)}
          {...{ messages, send, busy, draft, setDraft, close }}
          error={chatError}
          clear={() => {
            setMessages([]);
            setChatError("");
          }}
        />
      )}
      {dialog?.id && <Edit entry={dialog} {...{ book, refresh, close }} />}
      {note && (
        <div className="toast" role="status">
          {note}
        </div>
      )}
    </>
  );
}
createRoot(document.getElementById("root")).render(<App />);
