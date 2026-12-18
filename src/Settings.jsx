import { useRef, useState } from "react";
import {
  Sparkles,
  Server,
  CheckCircle2,
  Cable,
  Copy,
  Monitor,
  Sun,
  Moon,
} from "lucide-react";
import { BankSettings } from "./BankSettings";
import { api } from "./shared";

const themes = [
  ["system", "System", Monitor],
  ["light", "Lyst", Sun],
  ["dark", "Mørkt", Moon],
];

function ThemeSettings() {
  const [theme, setTheme] = useState(window.fjordTheme.preference);

  return (
    <section className="panel themeSettings">
      <div>
        <h2 id="theme-title">Tema</h2>
        <small>
          System følger browserens tema. Valget gælder kun i denne browser.
        </small>
      </div>
      <div className="themeOptions" role="group" aria-labelledby="theme-title">
        {themes.map(([value, label, Icon]) => (
          <button
            key={value}
            type="button"
            aria-pressed={theme === value}
            onClick={() => {
              window.fjordTheme.set(value);
              setTheme(value);
            }}
          >
            <Icon size={17} aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>
    </section>
  );
}

export function Settings({ llm, saved, banks, imports, refresh, bankResult }) {
  const [url, setUrl] = useState(llm.base_url);
  const [model, setModel] = useState(llm.model);
  const [key, setKey] = useState("");
  const [remove, setRemove] = useState(false);
  const [busy, setBusy] = useState("");
  const [feedback, setFeedback] = useState(null);
  const same = url.trim().replace(/\/+$/, "") === llm.base_url;
  const keep = same && llm.has_key && !remove;
  const valid = !!url.trim() && !!model.trim();
  async function submit(action) {
    if (busy) return;
    if (
      action === "reset" &&
      !window.confirm(
        "Slet de gemte indstillinger og en eventuel nøgle fra webappen? Fjord bruger derefter serverens standardindstillinger.",
      )
    )
      return;
    setBusy(action);
    setFeedback(null);
    try {
      const payload = {
        base_url: url,
        model,
        api_key: key,
        remove_key: remove,
      };
      if (action === "test") {
        await api("llm/test", payload);
        setFeedback({
          message: "Forbindelsen virker. Modellen svarede på testen.",
        });
      } else {
        const next =
          action === "reset"
            ? await api("llm", undefined, "DELETE")
            : await api("llm", payload, "PUT");
        setUrl(next.base_url);
        setModel(next.model);
        setKey("");
        setRemove(false);
        saved(next);
        setFeedback({
          message:
            action === "reset"
              ? "Serverens standardindstillinger er gendannet."
              : "Indstillingerne er gemt for hele husstanden.",
        });
      }
    } catch (e) {
      setFeedback({ error: true, message: e.message });
    } finally {
      setBusy("");
    }
  }
  return (
    <div className="settings">
      <ThemeSettings />
      {banks && (
        <BankSettings {...{ banks, imports, refresh }} result={bankResult} />
      )}
      <form
        className="panel"
        autoComplete="off"
        onChange={() => setFeedback(null)}
        onSubmit={(e) => {
          e.preventDefault();
          submit("save");
        }}
      >
        <div className="section">
          <h2>Sprogmodel</h2>
          <Server size={21} />
        </div>
        <p>Brug en modelserver, der understøtter OpenAI Chat Completions.</p>
        <fieldset disabled={!!busy}>
          <label>
            API-adresse
            <input
              type="url"
              required
              maxLength={1024}
              value={url}
              placeholder="http://modelserver:11434/v1"
              onChange={(e) => setUrl(e.target.value)}
              spellCheck={false}
            />
          </label>
          <small>
            Brug en adresse, som Fjord kan nå fra Docker. Fjord tilføjer selv
            /chat/completions.
          </small>
          <label>
            Modelnavn
            <input
              required
              maxLength={200}
              value={model}
              placeholder="Navnet på modellen på serveren"
              onChange={(e) => setModel(e.target.value)}
              spellCheck={false}
            />
          </label>
          <label>
            API-nøgle (valgfri)
            <input
              type="password"
              autoComplete="new-password"
              maxLength={4096}
              disabled={remove}
              value={key}
              placeholder={
                keep
                  ? "Behold den nuværende nøgle"
                  : "Indtast en nøgle, hvis serveren kræver det"
              }
              onChange={(e) => setKey(e.target.value)}
            />
          </label>
          {llm.has_key &&
            (same ? (
              <label className="check">
                <input
                  type="checkbox"
                  checked={remove}
                  onChange={(e) => {
                    setRemove(e.target.checked);
                    setKey("");
                  }}
                />
                Brug modellen uden den gemte nøgle
              </label>
            ) : (
              <small>Nøglen til den tidligere adresse følger ikke med.</small>
            ))}
          <div className="settingsButtons">
            <button
              type="button"
              disabled={!valid}
              onClick={() => submit("test")}
            >
              {busy === "test" ? "Tester…" : "Test forbindelse"}
            </button>
            <button className="dark" disabled={!valid}>
              {busy === "save" ? "Gemmer…" : "Gem indstillinger"}
            </button>
          </div>
          {feedback && (
            <p role={feedback.error ? "alert" : "status"}>{feedback.message}</p>
          )}
        </fieldset>
      </form>
      <aside className="panel">
        <div className="section">
          <h2>Spørg Fjord</h2>
          <Sparkles size={21} />
        </div>
        {llm.configured ? (
          <>
            <h3>
              <CheckCircle2 size={18} />
              {llm.model}
            </h3>
            <small>{llm.base_url}</small>
          </>
        ) : (
          <p>Chatten er ikke sat op endnu.</p>
        )}
        <p>
          Kun en kort testbesked sendes, når I tester forbindelsen. Testen
          gemmer ingen ændringer.
        </p>
        <p>
          Chatten sender samtalen, forretningsnavne, opsummerede udgifter,
          kategorier, månedlige mål og egne regler til den valgte server. Vælg
          en lokal server, hvis oplysningerne skal blive på hjemmenetværket.
        </p>
        <small>
          Alle med adgang til Fjord kan ændre disse indstillinger. En nøgle gemt
          her ligger i en separat fil på serveren og vises ikke igen. Brug kun
          et betroet netværk.
        </small>
        {llm.overridden && (
          <button
            className="block"
            disabled={!!busy}
            onClick={() => submit("reset")}
          >
            Gendan serverens standarder
          </button>
        )}
      </aside>
      <McpSettings />
    </div>
  );
}

function CopyField({ name, value, multiline = false }) {
  const ref = useRef(null);
  const [message, setMessage] = useState("");
  const Field = multiline ? "textarea" : "input";
  async function copy() {
    try {
      if (navigator.clipboard?.writeText)
        await navigator.clipboard.writeText(value);
      else {
        ref.current.focus();
        ref.current.select();
        if (!document.execCommand("copy")) throw Error();
      }
      setMessage("Kopieret");
    } catch {
      ref.current.focus();
      ref.current.select();
      setMessage("Teksten er markeret. Vælg Kopiér på enheden.");
    }
  }
  return (
    <div className="copyField">
      <div className="section">
        <label htmlFor={"copy-" + name}>{name}</label>
        <button
          className="plain more"
          onClick={copy}
          aria-label={"Kopiér " + name}
        >
          <Copy size={16} />
          Kopiér
        </button>
      </div>
      <Field
        ref={ref}
        id={"copy-" + name}
        value={value}
        readOnly
        rows={multiline ? value.split("\n").length : undefined}
        onFocus={(e) => e.target.select()}
      />
      {message && <small role="status">{message}</small>}
    </div>
  );
}

function McpSettings() {
  const url = window.location.origin + "/mcp/";
  const config = JSON.stringify(
    { mcpServers: { fjord: { type: "http", url } } },
    null,
    2,
  );
  return (
    <section className="panel mcp">
      <div className="section">
        <h2>Brug jeres egen chatbot med MCP</h2>
        <Cable size={22} />
      </div>
      <p>
        En chatbot med MCP kan læse jeres posteringer, kategorier og forbrug
        over tid. Hvis serveren har <code>MCP_ALLOW_IMPORTS=true</code>, kan
        chatbotten også forhåndsvise og importere PDF- og CSV-filer.
      </p>
      <ol>
        <li>
          Åbn chatbottens indstillinger for MCP, og tilføj en server med navnet{" "}
          <b>Fjord</b>.
        </li>
        <li>
          Vælg <b>Streamable HTTP</b>, og indsæt adressen med den sidste
          skråstreg. Der kræves ingen nøgle eller login.
        </li>
        <li>
          Gem og forbind. Prøv at spørge chatbotten “Hvilke måneder har vi
          udgifter for i Fjord?”
        </li>
      </ol>
      <CopyField name="MCP-adresse" value={url} />
      <details>
        <summary>Vis eksempel på JSON-konfiguration</summary>
        <CopyField name="JSON" value={config} multiline />
      </details>
      <small>
        Chatbotten skal kunne nå Fjord på jeres netværk. På en anden enhed skal
        I bruge serverens lokale netværksadresse og tillade værtsnavn og port i{" "}
        <code>MCP_ALLOWED_HOSTS</code>. Tilslut kun betroede chatbots, da de kan
        sende oplysninger videre til deres modeludbyder. Hold Fjord lukket mod
        internettet.
      </small>
    </section>
  );
}
