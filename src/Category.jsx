import { useState } from "react";
import {
  Baby,
  Bike,
  BriefcaseBusiness,
  Car,
  Check,
  ChevronDown,
  Coffee,
  Dumbbell,
  Flower2,
  Gift,
  GraduationCap,
  HeartPulse,
  House,
  Landmark,
  Layers,
  LayoutGrid,
  Music,
  Package,
  PawPrint,
  Phone,
  PiggyBank,
  Plane,
  Plus,
  Receipt,
  Search,
  Shield,
  ShoppingBag,
  ShoppingCart,
  Star,
  Tag,
  Ticket,
  Tv,
  Users,
  Utensils,
  Wrench,
  Zap,
} from "lucide-react";
import { Dialog } from "./shared";

const icons = {
  ShoppingCart: [ShoppingCart, "Indkøbsvogn"],
  Utensils: [Utensils, "Bestik"],
  Car: [Car, "Bil"],
  Zap: [Zap, "Strøm"],
  House: [House, "Hus"],
  ShoppingBag: [ShoppingBag, "Indkøbspose"],
  HeartPulse: [HeartPulse, "Hjerte"],
  Ticket: [Ticket, "Billet"],
  Baby: [Baby, "Barn"],
  Landmark: [Landmark, "Rådhus"],
  Users: [Users, "Gruppe"],
  Tv: [Tv, "Fjernsyn"],
  Phone: [Phone, "Telefon"],
  Shield: [Shield, "Skjold"],
  GraduationCap: [GraduationCap, "Studenterhue"],
  Gift: [Gift, "Gave"],
  Plane: [Plane, "Fly"],
  Package: [Package, "Pakke"],
  Receipt: [Receipt, "Kvittering"],
  Tag: [Tag, "Mærke"],
  Star: [Star, "Stjerne"],
  PawPrint: [PawPrint, "Pote"],
  Bike: [Bike, "Cykel"],
  PiggyBank: [PiggyBank, "Sparegris"],
  Coffee: [Coffee, "Kaffe"],
  Flower2: [Flower2, "Blomst"],
  Wrench: [Wrench, "Værktøj"],
  Dumbbell: [Dumbbell, "Træning"],
  BriefcaseBusiness: [BriefcaseBusiness, "Arbejde"],
  Music: [Music, "Musik"],
};

const defaults = {
  Groceries: ["ShoppingCart", "#16855d", "Grøn"],
  "Dining & takeaway": ["Utensils", "#d35924", "Orange"],
  Transport: ["Car", "#3468d9", "Blå"],
  "Home & utilities": ["Zap", "#bf800d", "Gylden"],
  Housing: ["House", "#7453c8", "Violet"],
  Shopping: ["ShoppingBag", "#c34088", "Pink"],
  "Health & care": ["HeartPulse", "#d34051", "Rød"],
  Leisure: ["Ticket", "#168ca8", "Turkis"],
  "Kids & toys": ["Baby", "#9661ce", "Lilla"],
  "Municipal fees": ["Landmark", "#496481", "Stålblå"],
  Memberships: ["Users", "#79852b", "Oliven"],
  Subscriptions: ["Tv", "#555ac5", "Indigo"],
  "Phone & internet": ["Phone", "#2983c6", "Himmelblå"],
  Insurance: ["Shield", "#137e81", "Blågrøn"],
  Education: ["GraduationCap", "#924590", "Blomme"],
  Gifts: ["Gift", "#db617b", "Rosa"],
  Travel: ["Plane", "#169f90", "Mint"],
  Other: ["Package", "#946c51", "Brun"],
  Uncategorised: ["Receipt", "#697381", "Grå"],
};
const palette = Object.values(defaults);
const extraIcons = Object.keys(icons).filter(
  (icon) => !palette.some(([key]) => key === icon),
);
export const otherGroup = { icon: "Layers", color: "#909bad" };

function customStyle(name, index) {
  const icon = extraIcons[index % extraIcons.length];
  const color = palette[index % palette.length][1];
  if (/^(kæledyr|hund|kat)$/i.test(name)) return { icon: "PawPrint", color };
  if (/^cyk(el|ler)/i.test(name)) return { icon: "Bike", color };
  return { icon, color };
}

export function suggestStyle(book, name) {
  // Keep the suggestion steady while typing, even when earlier categories were deleted.
  const used = new Set(
    book.categories.map((key) => {
      const { icon, color } = categoryStyle(book, key);
      return icon + color;
    }),
  );
  for (let i = 0; i < palette.length; i++) {
    const style = customStyle(name.trim(), i);
    if (!used.has(style.icon + style.color)) return style;
  }
  return customStyle(name, used.size);
}

export function categoryStyle(book, key) {
  if (Object.hasOwn(book.styles ?? {}, key)) return book.styles[key];
  if (Object.hasOwn(defaults, key)) {
    const [icon, color] = defaults[key];
    return { icon, color };
  }
  // Existing custom categories also need a stable style before their first edit.
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  return customStyle(key, hash);
}

export function CategoryIcon({ appearance, badge, children }) {
  const { icon, color } = appearance;
  const Icon =
    icon === "Layers"
      ? Layers
      : Object.hasOwn(icons, icon)
        ? icons[icon][0]
        : Tag;
  return (
    <span
      className={badge ? "categoryBadge" : "categoryIcon"}
      style={{ "--category": color }}
    >
      <Icon aria-hidden="true" size={badge ? 15 : 19} />
      {children}
    </span>
  );
}

export function CategoryBadge({ book, name, appearance, children }) {
  return (
    <CategoryIcon badge appearance={appearance ?? categoryStyle(book, name)}>
      {children ?? book.labels[name]}
    </CategoryIcon>
  );
}

export function CategoryFields({ name, style, patch, autoFocus }) {
  return (
    <>
      <label>
        Kategorinavn
        <span className="categoryName">
          <CategoryIcon appearance={style} />
          <input
            autoFocus={autoFocus}
            value={name}
            maxLength={60}
            placeholder="Fx Kæledyr"
            onChange={(e) => patch({ name: e.target.value })}
          />
        </span>
      </label>
      <fieldset className="styleChoices">
        <legend>Farve</legend>
        {palette.map(([, color, label]) => (
          <label key={color} title={label}>
            <input
              type="radio"
              name="color"
              aria-label={label}
              checked={style.color === color}
              onChange={() => patch({ style: { ...style, color } })}
            />
            <span style={{ background: color }}>
              {style.color === color && <Check size={17} />}
            </span>
          </label>
        ))}
      </fieldset>
      <fieldset className="styleChoices" style={{ "--category": style.color }}>
        <legend>Ikon</legend>
        {Object.entries(icons).map(([icon, [Icon, label]]) => (
          <label key={icon} title={label}>
            <input
              type="radio"
              name="icon"
              aria-label={label}
              checked={style.icon === icon}
              onChange={() => patch({ style: { ...style, icon } })}
            />
            <Icon size={20} />
          </label>
        ))}
      </fieldset>
    </>
  );
}

export function CategoryPicker({
  book,
  value,
  onChange,
  label = "Kategori",
  all,
  omit,
  onCreate,
  creating,
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const selected = value && book.labels[value];
  const caption =
    selected ||
    (all
      ? "Alle kategorier"
      : creating
        ? "Opret ny kategori"
        : "Vælg kategori");
  function close() {
    setOpen(false);
    setQuery("");
  }
  function choose(key) {
    close();
    onChange(key);
  }
  const options = open
    ? book.categories.filter(
        (key) =>
          key !== omit &&
          book.labels[key].toLowerCase().includes(query.trim().toLowerCase()),
      )
    : [];
  return (
    <>
      <button
        type="button"
        className="categoryTrigger"
        aria-haspopup="dialog"
        aria-label={label + ", " + caption}
        onClick={() => setOpen(true)}
      >
        {selected ? (
          <CategoryIcon appearance={categoryStyle(book, value)} />
        ) : (
          <LayoutGrid size={18} />
        )}
        <span>{caption}</span>
        <ChevronDown size={17} />
      </button>
      {open && (
        <Dialog
          title={omit ? label : "Vælg kategori"}
          variant="categoryDialog"
          close={close}
        >
          <div className="categorySearch">
            <Search size={17} />
            <input
              type="search"
              aria-label="Søg i kategorier"
              placeholder="Søg i kategorier"
              maxLength={60}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  options.length === 1 &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  choose(options[0]);
                }
              }}
            />
          </div>
          {onCreate && (
            <button
              type="button"
              className="plain newCategory"
              onClick={() => {
                close();
                onCreate(query.trim());
              }}
            >
              <Plus size={18} /> Opret ny kategori
            </button>
          )}
          <div className="categoryOptions">
            {all && !query && (
              <button
                type="button"
                aria-pressed={!value}
                onClick={() => choose("")}
              >
                <span className="categoryIcon">
                  <LayoutGrid size={18} />
                </span>{" "}
                Alle kategorier
                {!value && <Check size={17} />}
              </button>
            )}
            {options.map((key) => (
              <button
                type="button"
                key={key}
                aria-pressed={key === value}
                onClick={() => choose(key)}
              >
                <CategoryIcon appearance={categoryStyle(book, key)} />
                <span>{book.labels[key]}</span>
                {key === value && <Check size={17} />}
              </button>
            ))}
            {!options.length && <p>Ingen kategorier fundet.</p>}
          </div>
        </Dialog>
      )}
    </>
  );
}
