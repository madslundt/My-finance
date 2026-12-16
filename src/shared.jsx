import { useEffect, useRef } from "react";
import {
  X,
  ArrowRight,
  House,
  ShoppingCart,
  Utensils,
  Car,
  HeartPulse,
  ShoppingBag,
  Ticket,
  Users,
  Building2,
  Package,
  Phone,
  Wifi,
  Gift,
  Baby,
  Shield,
  GraduationCap,
  Receipt,
} from "lucide-react";

const icons = {
  Groceries: ShoppingCart,
  "Dining & takeaway": Utensils,
  Transport: Car,
  "Home & utilities": House,
  Housing: House,
  Shopping: ShoppingBag,
  "Health & care": HeartPulse,
  Leisure: Ticket,
  "Kids & toys": Baby,
  "Municipal fees": Building2,
  Memberships: Users,
  Subscriptions: Wifi,
  "Phone & internet": Phone,
  Insurance: Shield,
  Education: GraduationCap,
  Gifts: Gift,
  Uncategorised: Receipt,
};
export function CategoryIcon({ name }) {
  const Icon = icons[name] || Package;
  return (
    <span className="rowIcon">
      <Icon size={17} />
    </span>
  );
}
export const palette = [
  "#165fea",
  "#85a8ff",
  "#7dd0bf",
  "#ffa875",
  "#ffaabd",
  "#edba43",
  "#ada2df",
  "#65b2d8",
  "#df987a",
  "#93c778",
  "#bf8ebe",
  "#99a6ba",
  "#d48994",
  "#5eafab",
  "#c7b690",
  "#8084d2",
  "#e1b284",
  "#7ac1a5",
  "#8294b7",
];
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
  useEffect(() => {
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
  Groceries: "Dagligvarer",
  "Dining & takeaway": "Restaurant og takeaway",
  "Home & utilities": "Hjem og forbrug",
  Housing: "Bolig",
  Shopping: "Indkøb",
  "Health & care": "Sundhed og pleje",
  Leisure: "Fritid",
  "Kids & toys": "Børn og legetøj",
  "Municipal fees": "Kommunale udgifter",
  Memberships: "Kontingenter",
  Subscriptions: "Abonnementer",
  "Phone & internet": "Telefon og internet",
  Insurance: "Forsikring",
  Education: "Uddannelse",
  Gifts: "Gaver",
  Uncategorised: "Ukategoriseret",
  Other: "Andet",
  Travel: "Rejser",
  "Card repayment": "Betaling af kreditkort",
  Transfer: "Overførsel",
  Manual: "Manuelt fravalgt",
};
export const da = (key) => labels[key] ?? key;
