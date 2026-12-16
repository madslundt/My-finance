import {
  CategoryBadge,
  CategoryFields,
  CategoryPicker,
  suggestStyle,
} from "./Category";
import { useState, useRef, useEffect } from "react";
import Markdown from "react-markdown";
import {
  Upload,
  FileText,
  Send,
  LoaderCircle,
  Sparkles,
  Trash2,
  Check,
} from "lucide-react";
import { da, api, Dialog, shortDate, money } from "./shared";

function PreviewRows({ rows, book }) {
  return (
    <div className="preview">
      {rows.map((r, i) => (
        <div key={i}>
          <span>
            {r.merchant}
            <small>
              {shortDate(r.day)}
              {r.excluded && " · " + da(r.excluded)}
            </small>
            <CategoryBadge book={book} name={r.category} />
          </span>
          <b>{money(r.cents, true)}</b>
        </div>
      ))}
    </div>
  );
}

function InvoicePreview({ preview, book }) {
  const failures = preview.files.filter((f) => f.error);
  const ready = preview.files.filter((f) => f.added);
  return (
    <>
      <p>
        {ready.length} af {preview.files.length} fakturaer har nye posteringer.
      </p>
      {failures.length > 0 && (
        <p role="alert">
          {failures.length === 1
            ? "Én fil kan ikke importeres."
            : failures.length + " filer kan ikke importeres."}{" "}
          Kun fakturaer med nye, godkendte poster bliver gemt.
        </p>
      )}
      <div className="invoices">
        {preview.files.map((f, i) => {
          const heading = (
            <span>
              <b>{f.name}</b>
              {f.error ? (
                <small role="alert">{f.error}</small>
              ) : (
                <small>
                  {shortDate(f.start)} – {shortDate(f.end)} ·{" "}
                  {f.added ? f.added + " nye poster" : "Ingen nye poster"}
                  {f.duplicates > 0 ? " · " + f.duplicates + " dubletter" : ""}
                </small>
              )}
            </span>
          );
          return f.added ? (
            <details key={i}>
              <summary>
                {heading}
                <b>{money(f.total, true)}</b>
              </summary>
              <PreviewRows book={book} rows={f.rows} />
            </details>
          ) : (
            <div key={i}>{heading}</div>
          );
        })}
      </div>
      <div className="list">
        <div>
          Nye posteringer<b>{preview.added}</b>
        </div>
        <div>
          Dubletter sprunget over<b>{preview.duplicates}</b>
        </div>
        <div>
          Nettoudgifter<b>{money(preview.total, true)}</b>
        </div>
      </div>
    </>
  );
}

export function UploadDialog({ book, close, refresh }) {
  const input = useRef(null);
  const [files, setFiles] = useState([]),
    [account, setAccount] = useState("Budget"),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [preview, setPreview] = useState(null);
  const multiple = files.length > 1;
  const csv = files[0]?.name.toLowerCase().endsWith(".csv");
  function choose(list) {
    if (busy || !list.length) return;
    const next = Array.from(list);
    setFiles([]);
    if (
      next.length > 1 &&
      next.some((f) => !f.name.toLowerCase().endsWith(".pdf"))
    )
      return setError("Vælg flere PDF-fakturaer eller én CSV-fil ad gangen.");
    if (next.length > 24 || next.reduce((n, f) => n + f.size, 0) > 48000000)
      return setError("Vælg højst 24 fakturaer og 48 MB i alt.");
    if (next.some((f) => f.size > 12000000))
      return setError("Hver fil må højst fylde 12 MB.");
    setError("");
    setFiles(next);
  }
  async function submit(save) {
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      files.forEach((f, i) => {
        if (!save || !preview.files?.[i].error) form.append("file", f);
      });
      form.append("account", account.trim());
      form.append("save", String(save));
      const result = await api("import", form);
      if (save) {
        await refresh(result);
        close();
      } else setPreview(result);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      title="Importér udgifter"
      variant={multiple ? "batchDialog" : ""}
      close={() => !busy && close()}
    >
      {!preview ? (
        <>
          <p>
            Vælg en eller flere PDF-fakturaer fra Bank Norwegian eller én
            CSV-fil fra banken. Indtægter og saldi bliver ikke gemt.
          </p>
          <input
            hidden
            ref={input}
            type="file"
            multiple
            accept=".pdf,.csv"
            onChange={(e) => {
              choose(e.target.files);
              e.target.value = "";
            }}
          />
          <button
            className="drop"
            disabled={busy}
            onClick={() => input.current.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              choose(e.dataTransfer.files);
            }}
          >
            <Upload size={27} />
            {multiple
              ? files.length + " fakturaer valgt"
              : files[0]?.name || "Vælg filer, eller træk dem hertil"}
            <small>
              Op til 24 PDF-filer eller én CSV-fil · 12 MB pr. fil · 48 MB i alt
            </small>
          </button>
          {multiple && (
            <div className="invoices selection">
              {files.map((f, i) => (
                <div key={i}>
                  <span>{f.name}</span>
                  <button
                    className="plain square"
                    aria-label={"Fjern " + f.name}
                    disabled={busy}
                    onClick={() =>
                      setFiles(files.filter((_, idx) => idx !== i))
                    }
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}
            </div>
          )}
          {csv && (
            <>
              <label>
                Kontonavn
                <input
                  list="accounts"
                  value={account}
                  onChange={(e) => setAccount(e.target.value)}
                  maxLength={60}
                />
              </label>
              <datalist id="accounts">
                {[
                  ...new Set(
                    book.imports
                      .filter((i) => i.source === "CSV")
                      .map((i) => i.account),
                  ),
                ].map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </datalist>
              <small>
                Brug samme navn hver gang du importerer fra en konto, så Fjord
                kan genkende dubletter. Giv andre konti et andet navn.
              </small>
            </>
          )}
          <button
            className="dark block"
            disabled={!files.length || busy || (csv && !account.trim())}
            onClick={() => submit(false)}
          >
            {busy ? (
              <>
                <LoaderCircle size={16} />{" "}
                {multiple ? "Læser fakturaer…" : "Læser filen…"}
              </>
            ) : multiple ? (
              "Gennemgå " + files.length + " fakturaer"
            ) : (
              "Gennemgå fil"
            )}
          </button>
        </>
      ) : (
        <>
          {preview.files ? (
            <InvoicePreview book={book} preview={preview} />
          ) : (
            <>
              {" "}
              <p>
                {preview.account} · {shortDate(preview.start)} –{" "}
                {shortDate(preview.end)}
              </p>
              <div className="list">
                {[
                  [
                    "Nye udgifter og tilbagebetalinger",
                    preview.added - preview.excluded,
                  ],
                  ["Heraf tilbagebetalinger på kortet", preview.refunds],
                  ["Udeladt fra udgifter", preview.excluded],
                  ["Øvrige poster sprunget over", preview.skipped],
                  ["Dubletter sprunget over", preview.duplicates],
                  ["Nettoudgifter", money(preview.total, true)],
                ].map(([label, v]) => (
                  <div key={label}>
                    {label}
                    <b>{v}</b>
                  </div>
                ))}
              </div>
              {preview.added > 0 && (
                <PreviewRows book={book} rows={preview.rows} />
              )}
            </>
          )}
          {preview.added ? (
            <>
              <button
                className="dark block"
                disabled={busy}
                onClick={() => submit(true)}
              >
                <Check size={18} />
                {busy ? "Importerer…" : "Bekræft import"}
              </button>
            </>
          ) : preview.files?.some((f) => f.error) ? null : (
            <p>Alle posteringer er allerede importeret.</p>
          )}
          <button
            disabled={busy}
            className="plain block"
            onClick={() => {
              setPreview(null);
              setFiles([]);
              setError("");
            }}
          >
            Vælg andre filer
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </Dialog>
  );
}

export function ImportList({ book, refresh, openBatch, upload }) {
  const [remove, setRemove] = useState(null),
    [error, setError] = useState("");
  async function undo() {
    try {
      await api("import/" + remove.id, null, "DELETE");
      setRemove(null);
      await refresh();
    } catch (e) {
      setError(e.message);
    }
  }
  return (
    <section className="panel imports">
      <div className="section">
        <h2>Importhistorik</h2>
      </div>
      <p>
        Åbn en fil for at gennemgå fravalgte overførsler og kortbetalinger.
        Fjord springer positive beløb i CSV-filer, reserverede beløb og
        indbetalinger på kortet over.
      </p>
      {book.imports.map((i) => (
        <div className="batch" key={i.id}>
          <button className="plain" onClick={() => openBatch(i.id)}>
            <FileText size={23} />
            <span>
              <b>{i.account}</b> · {i.source === "CSV" ? "CSV" : "PDF"}
              <small>
                {shortDate(i.start)} – {shortDate(i.end)}
              </small>
            </span>
            <span>
              {i.n - i.excluded} medregnet · {i.excluded} udeladt
              <small>
                {i.skipped} sprunget over · {i.duplicates} dubletter
              </small>
            </span>
            <b>{money(i.total, true)}</b>
          </button>
          <button
            aria-label={"Fjern " + i.account}
            className="plain square"
            onClick={() => setRemove(i)}
          >
            <Trash2 size={17} />
          </button>
        </div>
      ))}
      {!book.imports.length && (
        <button onClick={upload}>
          <Upload size={17} />
          Importér det første kontoudtog
        </button>
      )}
      {remove && (
        <Dialog title="Fjern import?" close={() => setRemove(null)}>
          <p>
            Alle {remove.n} posteringer fra {remove.account} og dine ændringer
            til dem bliver slettet. Hvis andre filer indeholdt dubletter af
            disse poster, skal du importere filerne igen.
          </p>
          <button className="dark block" onClick={undo}>
            Fjern import
          </button>
          {error && <p role="alert">{error}</p>}
        </Dialog>
      )}
    </section>
  );
}

export function Edit({ entry, book, close, refresh }) {
  const [category, setCategory] = useState(entry.category),
    [draft, setDraft] = useState(null),
    [busy, setBusy] = useState(false),
    [saved, setSaved] = useState(false),
    [exclude, setExclude] = useState(!!entry.excluded),
    [remember, setRemember] = useState(false),
    [error, setError] = useState("");
  const style = draft && (draft.style ?? suggestStyle(book, draft.name));
  function changeDraft(next) {
    setDraft(next);
    setError("");
  }
  async function submit() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (!saved) {
        await api(
          "expense/" + entry.id,
          {
            category: draft ? { name: draft.name, style } : category,
            exclude,
            remember,
          },
          "PATCH",
        );
        setSaved(true);
      }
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
      title="Postering"
      close={() => !busy && close()}
      variant={draft ? "manageDialog expenseDialog" : "expenseDialog"}
    >
      <div className="expenseSummary">
        <div>
          <h3>{entry.merchant}</h3>
          <small>
            {shortDate(entry.day)} · {entry.account}
          </small>
        </div>
        <h2>
          {money(entry.cents, true)}
          {entry.cents < 0 && <small>tilbagebetalt</small>}
        </h2>
      </div>
      <fieldset className="expenseFields" disabled={busy || saved}>
        {draft ? (
          <>
            <div className="section">
              <h3>Ny kategori</h3>
              <button
                type="button"
                className="plain more"
                onClick={() => changeDraft(null)}
              >
                Annuller
              </button>
            </div>
            <CategoryFields
              autoFocus
              name={draft.name}
              style={style}
              patch={(values) => changeDraft({ ...draft, ...values })}
            />
          </>
        ) : (
          <div className="categoryField">
            Kategori
            <CategoryPicker
              book={book}
              value={category}
              onChange={setCategory}
              onCreate={(name) => changeDraft({ name })}
            />
          </div>
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
          />
          Brug kategorien til alle tidligere og fremtidige posteringer med samme
          beskrivelse
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={exclude}
            onChange={(e) => setExclude(e.target.checked)}
          />
          Udelad fra udgifter {entry.excluded ? " · " + da(entry.excluded) : ""}
        </label>
        <small>
          Brug dette til fx udlæg. Kategorien bevares, og I kan medregne
          posteringen igen.
        </small>
      </fieldset>
      <div className="expenseSave">
        {error && <p role="alert">{error}</p>}
        <button
          className="dark block"
          disabled={busy || (draft && !draft.name.trim())}
          onClick={submit}
        >
          {busy
            ? "Vent…"
            : saved
              ? "Gemt · Hent posteringer igen"
              : draft
                ? "Opret kategori og gem"
                : "Gem ændringer"}
        </button>
      </div>
    </Dialog>
  );
}

export function Chat({
  manageChat,
  setManageChat,
  review,
  llm,
  periodName,
  messages,
  send,
  busy,
  error,
  draft,
  setDraft,
}) {
  const conversation = useRef(null);
  useEffect(() => {
    const scroll = conversation.current;
    if (scroll) scroll.scrollTop = scroll.scrollHeight;
  }, [busy, messages, error]);
  return (
    <>
      <small className="chatContext">
        {manageChat ? "Alle datoer" : periodName} · {llm.model}
      </small>
      <div className="chatMode">
        <button
          aria-pressed={!manageChat}
          disabled={busy}
          onClick={() => setManageChat(false)}
        >
          Udgifter
        </button>
        <button
          aria-pressed={manageChat}
          disabled={busy}
          onClick={() => setManageChat(true)}
        >
          Kategorier og regler
        </button>
      </div>
      <div className="conversation" role="log" ref={conversation}>
        {manageChat && !messages.length && (
          <div className="manageIntro">
            <h3>Hvad vil I ændre?</h3>
            <p>
              Beskriv en kategori eller regel. I kan rette forslaget og se de
              berørte posteringer, før I bekræfter. Regler gælder på tværs af
              perioder. Fjord sender kategorinavne og egne regler til modellen.
            </p>
            <button
              onClick={() =>
                setDraft(
                  "Opret en regel, så beskrivelser med Dyrlæge får den nye kategori Kæledyr. Medtag også tidligere køb.",
                )
              }
            >
              Indsæt et eksempel
            </button>
          </div>
        )}
        {!messages.length && !manageChat && (
          <>
            <Sparkles size={30} />
            <h3>Hvad vil I gerne undersøge?</h3>
            <p>
              Spørg om jeres fælles udgifter. Fjord bruger månedstal og udgifter
              pr. forretning for den valgte og den foregående periode. Tjek
              svarene mod jeres kontoudtog.
            </p>
            {[
              "Hvor kan vi spare næste måned?",
              "Hvad har ændret sig siden forrige periode?",
              "Hvor bruger vi flest penge på indkøb?",
            ].map((q) => (
              <button key={q} onClick={() => send(q)}>
                {q}
              </button>
            ))}
          </>
        )}
        {messages.map((m, i) => (
          <div key={i} className={m.role}>
            <Markdown
              skipHtml
              disallowedElements={["img", "a"]}
              unwrapDisallowed
            >
              {m.content}
            </Markdown>
            {m.proposal && (
              <div className="proposal">
                <b>{m.summary}</b>
                {i === messages.length - 1 && (
                  <button
                    className="dark block"
                    disabled={busy}
                    onClick={() => review(m.proposal)}
                  >
                    Gennemgå forslag
                  </button>
                )}
              </div>
            )}
          </div>
        ))}
        {busy && (
          <p className="thinking">
            <LoaderCircle size={18} />{" "}
            {manageChat ? "Forbereder forslag…" : "Gennemgår jeres udgifter…"}
          </p>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(draft);
        }}
      >
        <input
          placeholder={
            manageChat ? "Beskriv ændringen…" : "Spørg om jeres udgifter…"
          }
          aria-label="Besked"
          value={draft}
          maxLength={2000}
          onChange={(e) => setDraft(e.target.value)}
        />
        <button
          className="dark square"
          disabled={!draft.trim() || busy}
          aria-label="Send"
        >
          <Send size={18} />
        </button>
      </form>
    </>
  );
}
