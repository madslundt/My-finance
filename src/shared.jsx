import { useLayoutEffect, useRef } from "react";
import { X, ArrowRight } from "lucide-react";

export function money(value, exact = false) {
  if (value == null) return "—";
  return (
    (value / 100).toLocaleString("da-DK", {
      maximumFractionDigits: exact ? 2 : 0,
      minimumFractionDigits: exact ? 2 : 0,
    }) + "\u00a0kr."
  );
}
export const monthName = (m) =>
  new Date(m + "-01T12:00:00").toLocaleDateString("da-DK", {
    month: "long",
    year: "numeric",
  });
export const shortDate = (d) =>
  new Date(d + "T12:00:00").toLocaleDateString("da-DK", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
export const sum = (rows) => rows.reduce((s, r) => s + r.cents, 0);
export async function api(route, body, method) {
  const opt = {
    headers: {},
    method: method || (body ? "POST" : "GET"),
  };
  if (body instanceof FormData) opt.body = body;
  else if (body) {
    opt.body = JSON.stringify(body);
    opt.headers["Content-Type"] = "application/json";
  }
  const res = await fetch("/api/" + route, opt).catch(() => {
    throw Error("Ingen forbindelse til Fjord. Prøv igen.");
  });
  const result = await res.json().catch(() => ({}));
  if (!res.ok)
    throw Error(
      typeof result.detail === "string"
        ? result.detail
        : "Noget gik galt. Tjek oplysningerne, og prøv igen.",
    );
  return result;
}
export function Logo() {
  return (
    <span className="logo">
      <img alt="" src="/mark.svg" />
      Fjord
    </span>
  );
}
export function More({ onClick }) {
  return (
    <button className="plain more" onClick={onClick}>
      Se alle <ArrowRight size={19} />
    </button>
  );
}
export function Dialog({ title, close, children, variant = "" }) {
  const ref = useRef(null);
  // Close before React removes the dialog so the browser restores trigger focus.
  useLayoutEffect(() => {
    const el = ref.current;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={variant}
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="inside">
        <div className="section">
          <h2>{title}</h2>
          <button className="plain square" aria-label="Luk" onClick={close}>
            <X size={21} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

const labels = {
  Rule: "Automatisk regel",
  "Card repayment": "Betaling af kreditkort",
  Transfer: "Overførsel",
  Manual: "Manuelt fravalgt",
};
export const da = (key) => labels[key] ?? key;
