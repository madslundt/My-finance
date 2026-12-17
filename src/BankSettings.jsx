import { useState } from "react";
import { Landmark, RefreshCw, ArrowUpRight } from "lucide-react";
import { api, shortDate } from "./shared";
import { addDays, today } from "./periods";

const messages = {
  connected: "Forbindelsen er oprettet. Kontrollér kontovalget nedenfor.",
  cancelled: "Godkendelsen blev afbrudt. Prøv igen, når du er klar.",
  invalid: "Linket er udløbet eller åbnet i en anden browser. Start igen her.",
  empty: "Ingen tilknyttede DKK-konti. Tjek kontiene i Enable Banking.",
  error: "Kunne ikke oprette forbindelsen. Tjek opsætningen og prøv igen.",
};

function History({ busy, connect, card }) {
  const [start, setStart] = useState("");
  return (
    <details className="bankHistory">
      <summary>Hent ældre posteringer</summary>
      <p>
        Vælg en dato mindst 90 dage tilbage. Godkend i banken, og start
        importen, når du er tilbage i Fjord. Banken bestemmer, hvor langt
        tilbage du kan hente posteringer.{" "}
        {card &&
          "Bank Norwegian giver adgang til ældre posteringer i én time efter godkendelsen."}
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          connect(start);
        }}
      >
        <label>
          Bogført fra og med
          <input
            type="date"
            required
            max={addDays(today(), -90)}
            value={start}
            onChange={(e) => setStart(e.target.value)}
          />
        </label>
        <button disabled={busy || !start}>
          Godkend historik i banken{" "}
          <ArrowUpRight size={17} aria-hidden="true" />
        </button>
      </form>
    </details>
  );
}

function Accounts({ institution, accounts, names, run, busy, historyFrom }) {
  const card = institution === "norwegian";
  const list = "bankNames-" + institution;
  const [values, setValues] = useState(accounts);
  const [includeHistory, setIncludeHistory] = useState(!!historyFrom);
  const selected = values.filter((a) => a.selected);
  const changed = JSON.stringify(values) !== JSON.stringify(accounts);
  function patch(id, change) {
    setValues((old) => old.map((a) => (a.id === id ? { ...a, ...change } : a)));
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        run(
          changed ? "save" : "sync",
          Object.fromEntries(selected.map((a) => [a.id, a.name])),
          includeHistory ? historyFrom : null,
        );
      }}
    >
      <fieldset disabled={!!busy}>
        <legend>Konti til daglig import</legend>
        {values.map((a) => (
          <div className="bankAccount" key={a.id}>
            <label className="check">
              <input
                type="checkbox"
                checked={a.selected}
                onChange={(e) =>
                  patch(a.id, {
                    selected: e.target.checked,
                    name:
                      card &&
                      !a.name &&
                      !values.some((v) => v.name === "Bank Norwegian")
                        ? "Bank Norwegian"
                        : a.name,
                  })
                }
              />
              {a.label}
            </label>
            {a.selected && (
              <label>
                Kontonavn
                <input
                  list={list}
                  value={a.name}
                  required
                  readOnly={a.locked}
                  maxLength={60}
                  placeholder={card ? "Bank Norwegian" : "Fx Budget"}
                  onChange={(e) => patch(a.id, { name: e.target.value })}
                />
              </label>
            )}
          </div>
        ))}
        <datalist id={list}>
          {names.map((n) => (
            <option value={n} key={n} />
          ))}
        </datalist>
        <small>
          {card
            ? "Vælg kun kreditkortet. Brug navnet Bank Norwegian for at matche tidligere PDF-fakturaer."
            : "Brug samme kontonavn som ved CSV-import."}{" "}
          Navnet låses efter første synkronisering. Tjek for dubletter, hvis
          banken bruger en anden tekst eller dato.
        </small>
        {historyFrom && (
          <label className="check">
            <input
              type="checkbox"
              checked={includeHistory}
              onChange={(e) => setIncludeHistory(e.target.checked)}
            />
            Hent også historik fra {shortDate(historyFrom)} denne gang
          </label>
        )}
        <div className="settingsButtons">
          <button
            className="dark"
            disabled={
              (!changed && !selected.length) ||
              selected.some((a) => !a.name.trim())
            }
          >
            <RefreshCw size={17} aria-hidden="true" />
            {busy === "save" || busy === "sync"
              ? "Arbejder…"
              : includeHistory && selected.length
                ? "Importér fra " + shortDate(historyFrom)
                : !changed
                  ? "Synkroniser nu"
                  : selected.length
                    ? "Gem og synkroniser"
                    : "Sæt import på pause"}
          </button>
        </div>
      </fieldset>
    </form>
  );
}

export function BankSettings({ banks, imports, refresh, result }) {
  if (!banks.danske.configured)
    return (
      <section className="panel bankSettings">
        <div className="section">
          <h2>Bankforbindelser</h2>
          <Landmark size={22} aria-hidden="true" />
        </div>
        <p>
          Hent automatisk posteringer fra Danske Bank og Bank Norwegian hver
          dag.
        </p>
        <small>
          Konfigurér Enable Banking på serveren som beskrevet i{" "}
          <code>docs/enable-banking.md</code>. Du kan stadig importere CSV og
          PDF.
        </small>
      </section>
    );
  const target = result.startsWith("norwegian-") ? "norwegian" : "danske";
  const origin = banks.danske.setup_origin;
  const canAuthorize = origin === window.location.origin;
  const loopback =
    origin &&
    ["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname);
  return (
    <>
      {!canAuthorize && (
        <section className="panel bankSettings">
          <div className="section">
            <h2>Bankforbindelser</h2>
            <Landmark size={22} aria-hidden="true" />
          </div>
          {origin ? (
            <>
              <p>
                Forbind Danske Bank eller Bank Norwegian, forny adgang og hent
                ældre posteringer på den adresse, der er registreret hos Enable
                Banking.
              </p>
              {loopback && (
                <small>
                  Brug computeren med den lokale HTTPS-forbindelse til Fjord.
                  Hvis du bruger en SSH-tunnel, skal den være åben under
                  godkendelsen.
                </small>
              )}
              <div className="settingsButtons">
                <a
                  className="bankSetupLink"
                  href={origin + "/#bank-setup"}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Åbn bankopsætning på {origin}{" "}
                  <ArrowUpRight size={17} aria-hidden="true" />
                </a>
              </div>
            </>
          ) : (
            <p role="alert">
              Kontrollér returadressen i serverens opsætning af Enable Banking.
            </p>
          )}
        </section>
      )}
      {canAuthorize && Object.values(banks).some((b) => !b.accounts) && (
        <section className="panel bankSettings">
          <h2>Første gang du forbinder en konto</h2>
          <p>
            Vælg <b>Activate by linking accounts</b> ved Fjord i{" "}
            <a
              href="https://enablebanking.com/cp/applications"
              target="_blank"
              rel="noopener noreferrer"
            >
              Enable Banking
            </a>
            . Tilknyt din konto der, og vend derefter tilbage til denne fane for
            at forbinde banken.
          </p>
        </section>
      )}
      {Object.entries(banks).map(
        ([institution, bank]) =>
          (canAuthorize || bank.accounts || bank.error) && (
            <Connection
              key={institution}
              {...{ institution, bank, imports, refresh, canAuthorize }}
              result={
                target === institution ? result.replace(/^norwegian-/, "") : ""
              }
            />
          ),
      )}
    </>
  );
}

function Connection({
  institution,
  bank,
  imports,
  refresh,
  result,
  canAuthorize,
}) {
  const card = institution === "norwegian";
  const sources = card
    ? ["Bank Norwegian", "Bank Norwegian · API"]
    : ["CSV", "Danske Bank"];
  const route = (action = "") =>
    "bank" + action + "?institution=" + institution;
  const [busy, setBusy] = useState("");
  const [feedback, setFeedback] = useState(
    messages[result]
      ? { message: messages[result], error: result !== "connected" }
      : null,
  );
  const accounts = bank.accounts;
  async function run(action, selection, historyFrom = null) {
    if (busy) return;
    if (
      action === "disconnect" &&
      !window.confirm(
        "Afbryd forbindelsen til " +
          bank.name +
          " og stop daglig import? Allerede importerede posteringer bevares.",
      )
    )
      return;
    setBusy(action);
    setFeedback(null);
    try {
      if (action === "connect") {
        const { url } = await api(route("/connect"), {
          history_from: historyFrom,
        });
        window.location.assign(url);
        return;
      }
      let message;
      if (action === "disconnect") {
        await api(route(), null, "DELETE");
        message = "Bankforbindelsen er afbrudt.";
      } else {
        if (action === "save")
          await api(route("/accounts"), { accounts: selection }, "PUT");
        if (Object.keys(selection).length) {
          const r = await api(route("/sync"), { history_from: historyFrom });
          message = [
            r.added === 1 ? "1 ny postering" : r.added + " nye posteringer",
            r.duplicates === 1 ? "1 dublet" : r.duplicates + " dubletter",
            r.skipped + " sprunget over",
          ].join(" · ");
          if (r.oldest) {
            const dates = Object.entries(r.oldest).map(
              ([name, day]) =>
                name + " · " + (day ? shortDate(day) : "ingen udgifter"),
            );
            message +=
              ". Ældste udgift i bankens svar pr. konto – " +
              dates.join(", ") +
              ".";
          }
        } else message = "Daglig import er sat på pause.";
      }
      await refresh();
      setFeedback({ message });
    } catch (e) {
      setFeedback({ message: e.message, error: true });
      await refresh().catch(() => {});
    } finally {
      setBusy("");
    }
  }
  return (
    <section className="panel bankSettings">
      <div className="section">
        <h2>{bank.name}</h2>
        <Landmark size={22} aria-hidden="true" />
      </div>
      <p>
        {card
          ? "Fjord henter bogførte køb og refusioner på kreditkortet i DKK. Kendte indbetalinger springes over."
          : "Fjord henter bogførte udgifter på dine DKK-konti."}{" "}
        Enable Banking giver kun læseadgang. Importen kører dagligt og dækker
        som standard op til 90 dage første gang.
      </p>
      {accounts && (
        <>
          <small>
            {bank.last
              ? "Senest synkroniseret " +
                new Date(bank.last).toLocaleString("da-DK", {
                  dateStyle: "medium",
                  timeStyle: "short",
                })
              : "Endnu ikke synkroniseret"}
            {!bank.renew &&
              " · Adgang til " +
                new Date(bank.expires).toLocaleDateString("da-DK")}
          </small>
          {bank.renew ? (
            <p role="alert">Forny adgangen for at genoptage importen.</p>
          ) : (
            <Accounts
              key={JSON.stringify([accounts, bank.history_from])}
              historyFrom={bank.history_from}
              accounts={accounts}
              institution={institution}
              names={[
                ...new Set(
                  imports
                    .filter((i) => sources.includes(i.source))
                    .map((i) => i.account),
                ),
              ]}
              run={run}
              busy={busy}
            />
          )}
        </>
      )}
      {bank.error && !bank.renew && bank.error !== feedback?.message && (
        <p role="alert">{bank.error}</p>
      )}
      {feedback && (
        <p role={feedback.error ? "alert" : "status"}>{feedback.message}</p>
      )}
      {canAuthorize && (
        <History
          busy={!!busy}
          card={card}
          connect={(start) => run("connect", null, start)}
        />
      )}
      <div className="settingsButtons">
        {accounts && (
          <button disabled={!!busy} onClick={() => run("disconnect")}>
            {busy === "disconnect" ? "Afbryder…" : "Afbryd forbindelse"}
          </button>
        )}
        {canAuthorize && (
          <button
            disabled={!!busy}
            className={!accounts || bank.renew ? "dark" : ""}
            onClick={() => run("connect")}
          >
            {busy === "connect"
              ? "Åbner banken…"
              : accounts
                ? "Forny adgang"
                : "Forbind " + bank.name}{" "}
            <ArrowUpRight size={17} aria-hidden="true" />
          </button>
        )}
      </div>
    </section>
  );
}
