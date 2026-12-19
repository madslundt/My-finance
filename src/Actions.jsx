import { InvestmentPreview } from "./Investments";
import { savingsKinds } from "./savingsData";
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
  // Only a display hint. The server validates the original file and selects
  // the parser. Both header names are ASCII, also in UTF-16 after removing NULs.
  const [changes, setChanges] = useState({});
  const [depotFile, setDepotFile] = useState(null);
  const [holdingsFile, setHoldingsFile] = useState(null);
  const [depotNumber, setDepotNumber] = useState("");
  const [snapshotDate, setSnapshotDate] = useState("");
  const usesDepots = csv && depotFile === files[0];
  const holdings = csv && holdingsFile === files[0];
  const needsMetadata =
    holdings &&
    !/Nordnet\s+kontonummer\s+[0-9]+\s*,\s*\d{4}-\d{2}-\d{2}(?:\s*\(\d+\))?\.csv$/i.test(
      files[0].name,
    );
  useEffect(() => {
    if (!csv) return;
    let active = true;
    const file = files[0];
    file
      .slice(0, 4096)
      .text()
      .then((text) => {
        const header = text.replaceAll("\0", "").split(/[\r\n]/, 1)[0];
        if (
          active &&
          /\bdepot\b/i.test(header) &&
          /\btransaktionstype\b/i.test(header)
        )
          setDepotFile(file);
        if (active && /\bgak\b/i.test(header) && /seneste kurs/i.test(header))
          setHoldingsFile(file);
      })
      .catch(() => {
        // If the hint is unavailable, the normal preview still checks the file.
      });
    return () => {
      active = false;
    };
  }, [files, csv]);
  function choose(list) {
    if (busy || !list.length) return;
    const next = Array.from(list);
    setChanges({});
    setDepotNumber("");
    setSnapshotDate("");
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
      if (needsMetadata) {
        form.append("depot_number", depotNumber.trim());
        form.append("snapshot_date", snapshotDate);
      }
      if (save && preview.source === "Nordnet" && Object.keys(changes).length)
        form.append("investment_names", JSON.stringify({ aliases: changes }));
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
      title="Importér posteringer"
      variant={multiple ? "batchDialog" : ""}
      close={() => !busy && close()}
    >
      {!preview ? (
        <>
          <p>
            Vælg en eller flere PDF-fakturaer fra Bank Norwegian eller én
            CSV-fil fra banken eller Nordnet. Fra Nordnet kan du importere både
            transaktioner og en aktietabel. Behold aktietabellens filnavn med
            depotnummer og dato.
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
          {holdings ? (
            needsMetadata ? (
              <>
                <p>
                  Filnavnet mangler depotnummer eller dato. Brug samme
                  depotnummer som i transaktionsfilen.
                </p>
                <label>
                  Depotnummer
                  <input
                    inputMode="numeric"
                    maxLength={30}
                    value={depotNumber}
                    onChange={(e) => setDepotNumber(e.target.value)}
                  />
                </label>
                <label>
                  Dato for beholdninger
                  <input
                    type="date"
                    value={snapshotDate}
                    onChange={(e) => setSnapshotDate(e.target.value)}
                  />
                </label>
              </>
            ) : (
              <p>Fjord læser depotnummer og dato fra aktietabellens filnavn.</p>
            )
          ) : usesDepots ? (
            <p>Fjord læser depoterne direkte fra Nordnet-filen.</p>
          ) : (
            csv && (
              <>
                <label>
                  Kontonavn ved bankimport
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
                        .filter(
                          (i) =>
                            i.source === "CSV" || i.source === "Danske Bank",
                        )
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
            )
          )}
          <button
            className="dark block"
            disabled={
              !files.length ||
              busy ||
              (needsMetadata && (!depotNumber.trim() || !snapshotDate)) ||
              (csv && !holdings && !usesDepots && !account.trim())
            }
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
          {preview.source === "Nordnet" ? (
            <InvestmentPreview
              aliases={book.investment_aliases}
              {...{ preview, changes, setChanges, busy }}
            />
          ) : preview.files ? (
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
              {preview.added > 0 ? (
                <PreviewRows book={book} rows={preview.rows} />
              ) : preview.can_save ? (
                <p>
                  Bekræft importen, så Fjord kan genkende overførsler mellem
                  dine konti.
                </p>
              ) : null}
            </>
          )}
          {preview.added || preview.can_save ? (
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
            <p>Ingen nye posteringer at importere.</p>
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
  const imports = [...book.imports, ...book.investment_imports].sort(
    (a, b) => b.id - a.id,
  );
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
        Overførsler mellem egne konti skjules, når begge sider kan matches
        entydigt. Investeringer vises særskilt fra udgifterne.
      </p>
      {imports.map((i) => (
        <div className="batch" key={i.id}>
          <button
            className="plain"
            disabled={!i.n}
            onClick={() => openBatch(i)}
          >
            <FileText size={23} />
            <span>
              <b>{i.account}</b> ·{" "}
              {i.source === "Bank Norwegian"
                ? "PDF"
                : i.source === "Nordnet"
                  ? i.snapshot
                    ? "Beholdninger"
                    : "Transaktioner"
                  : i.source}
              <small>
                {shortDate(i.start)} – {shortDate(i.end)}
              </small>
            </span>
            <span>
              {i.source === "Nordnet"
                ? i.depots === 1
                  ? book.investment_aliases[i.depot] || i.label
                  : i.depots + " depoter"
                : i.n - i.excluded + " medregnet · " + i.excluded + " udeladt"}
              <small>
                {i.skipped} sprunget over · {i.duplicates} dubletter
              </small>
            </span>
            <b>
              {i.source === "Nordnet" ? i.n + " poster" : money(i.total, true)}
            </b>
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
      {!imports.length && (
        <button onClick={upload}>
          <Upload size={17} />
          Importér det første kontoudtog
        </button>
      )}
      {remove && (
        <Dialog title="Fjern import?" close={() => setRemove(null)}>
          <p>
            Importen fra {remove.account} og dine ændringer til den bliver
            slettet. Overførsler kan blive synlige igen. Hvis andre filer
            indeholdt dubletter af disse poster, skal du importere filerne igen.
            {["Danske Bank", "Bank Norwegian · API"].includes(remove.source) &&
              " En ny synkronisering kan hente posterne igen."}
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
  const bulk = !!entry.ids;
  const [category, setCategory] = useState(entry.category ?? ""),
    [status, setStatus] = useState(""),
    [draft, setDraft] = useState(null),
    [busy, setBusy] = useState(false),
    [saved, setSaved] = useState(false),
    [excluded, setExcluded] = useState(!!entry.excluded),
    [savings, setSavings] = useState(entry.savings?.override),
    [rule, setRule] = useState(""),
    [error, setError] = useState("");
  const style = draft && (draft.style ?? suggestStyle(book, draft.name));
  const repeatSavings = rule === "savings";
  const exclude = excluded || !!savings || rule === "exclude";
  const savingsKind = exclude ? (savings ?? entry.savings?.default) : "";
  const exactRule =
    !bulk &&
    book.rules.find(
      (r) =>
        r.kind === "exact" &&
        r.pattern.toLowerCase() === entry.merchant.toLowerCase(),
    );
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
        const target = draft ? { name: draft.name, style } : category;
        if (bulk) {
          await api(
            "expenses",
            {
              ids: entry.ids,
              category: target || undefined,
              exclude: status ? status === "exclude" : undefined,
            },
            "PATCH",
          );
        } else {
          await api(
            "expense/" + entry.id,
            {
              category: target,
              exclude,
              remember: rule === "category",
              remember_exclusion: rule === "exclude",
              remember_savings: repeatSavings,
              savings: repeatSavings
                ? savingsKind
                : exclude && savings !== entry.savings?.override
                  ? savings
                  : undefined,
            },
            "PATCH",
          );
        }
        setSaved(true);
      }
      await refresh();
      if (bulk) entry.clearSelection();
      close();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={
        bulk
          ? `Rediger ${entry.ids.length} ${entry.ids.length === 1 ? "postering" : "posteringer"}`
          : "Postering"
      }
      close={() => !busy && close()}
      variant={draft ? "manageDialog expenseDialog" : "expenseDialog"}
    >
      {!bulk && (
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
      )}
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
              emptyOption={bulk ? "Behold nuværende kategori" : undefined}
              onChange={setCategory}
              onCreate={(name) => changeDraft({ name })}
            />
          </div>
        )}
        {bulk ? (
          <label>
            Status
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Behold nuværende status</option>
              <option value="exclude">Udelad fra udgifter</option>
              <option value="include">Medregn i udgifter</option>
            </select>
          </label>
        ) : (
          <>
            <label className="check">
              <input
                type="checkbox"
                checked={rule === "category"}
                disabled={rule === "exclude" || repeatSavings}
                onChange={(e) => setRule(e.target.checked ? "category" : "")}
              />
              Brug kategorien til alle tidligere og fremtidige posteringer med
              samme beskrivelse
            </label>
            {entry.savings && (
              <>
                <label>
                  Opsparing
                  <select
                    value={savingsKind}
                    onChange={(e) => {
                      const kind = e.target.value;
                      if (!kind && repeatSavings) setRule("");
                      setSavings(kind === entry.savings.default ? null : kind);
                      if (kind && kind === entry.savings.default)
                        setExcluded(true);
                    }}
                  >
                    {Object.entries(savingsKinds).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                {savingsKind && (
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={repeatSavings}
                      disabled={rule === "category"}
                      onChange={(e) =>
                        setRule(e.target.checked ? "savings" : "")
                      }
                    />
                    Brug samme valg under Opsparing til alle tidligere og
                    fremtidige posteringer med samme beskrivelse
                  </label>
                )}
                <small>
                  {repeatSavings
                    ? "Gælder alle bankkonti. Det erstatter tidligere opsparingsvalg på matchende bankposter og udelader dem fra udgifter."
                    : entry.savings.rule
                      ? "Nye bankposter med denne beskrivelse får automatisk valget “" +
                        savingsKinds[entry.savings.rule] +
                        "”."
                      : "Overførsler udelades fra udgifter. Valget gælder kun denne postering."}
                  {savingsKind === "nordnet" &&
                    " Fjord bruger Nordnets egne beløb, når I har importeret indbetalinger eller hævninger i DKK."}
                  {entry.savings.default &&
                    " Det fælles valg er “" +
                      savingsKinds[entry.savings.default] +
                      "”."}
                  {!repeatSavings &&
                    exclude &&
                    entry.savings.override != null &&
                    savings != null && (
                      <button
                        className="plain resetSavings"
                        type="button"
                        onClick={() => setSavings(null)}
                      >
                        Følg fælles valg
                      </button>
                    )}
                </small>
              </>
            )}
            <label className="check">
              <input
                type="checkbox"
                checked={exclude}
                onChange={(e) => {
                  setExcluded(e.target.checked);
                  if (!e.target.checked && entry.savings) setSavings(null);
                  if (rule === "exclude" || repeatSavings) setRule("");
                }}
              />
              Udelad fra udgifter{" "}
              {entry.excluded ? " · " + da(entry.excluded) : ""}
            </label>
            {exclude && !repeatSavings && (
              <label className="check exclusionRule">
                <input
                  type="checkbox"
                  checked={rule === "exclude"}
                  disabled={rule === "category"}
                  onChange={(e) => setRule(e.target.checked ? "exclude" : "")}
                />
                Udelad også alle tidligere og fremtidige posteringer med samme
                beskrivelse
              </label>
            )}
            {rule === "exclude" ? (
              <small>
                Gælder alle konti. De øvrige posteringer beholder deres
                kategori.
                {exactRule &&
                  !exactRule.exclude &&
                  " Dette erstatter den nuværende kategoriregel for beskrivelsen."}
              </small>
            ) : rule === "category" && exclude ? (
              <small>
                Fjern markeringen ved kategorireglen for at gemme en regel om
                udeladelse.
              </small>
            ) : savingsKind ? null : (
              <small>
                Brug dette til fx udlæg. Kategorien bevares, og I kan medregne
                posteringen igen.
              </small>
            )}
          </>
        )}
      </fieldset>
      <div className="expenseSave">
        {error && <p role="alert">{error}</p>}
        <button
          className="dark block"
          disabled={
            busy || (draft ? !draft.name.trim() : bulk && !category && !status)
          }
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
  review,
  history,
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
  const latestChange = messages.findLastIndex((m) => m.proposal || m.saved);
  useEffect(() => {
    const scroll = conversation.current;
    if (scroll && messages.length) scroll.scrollTop = scroll.scrollHeight;
  }, [busy, messages, error]);
  return (
    <>
      <small className="chatContext">
        {periodName} · {llm.model}
      </small>
      <div className="conversation" role="log" ref={conversation}>
        {!messages.length && (
          <>
            <Sparkles size={30} />
            <h3>Hvad vil I have hjælp til?</h3>
            <p>
              Spørg om jeres udgifter, opret eller ret kategorier, og få hjælp
              til at kategorisere posteringer. I gennemgår og bekræfter selv
              alle ændringer.
            </p>
            {[
              history
                ? "Hvordan afviger vores udgifter fra vores typiske forbrug?"
                : "Hvad har ændret sig siden forrige periode?",
              "Hvilke posteringer mangler en kategori?",
              "Foreslå månedlige mål for alle kategorier",
              "Opret en kategori til kæledyr",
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
                {i === latestChange && (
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
            <LoaderCircle size={18} /> Fjord tænker…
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
        <textarea
          placeholder="Skriv til Fjord…"
          aria-label="Besked"
          value={draft}
          maxLength={2000}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing)
              return;
            e.preventDefault();
            e.currentTarget.form.requestSubmit();
          }}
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
