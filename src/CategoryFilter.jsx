import { useState } from "react";
import { ChevronDown, ListFilter, Search } from "lucide-react";
import { CategoryIcon, categoryStyle } from "./Category";
import { Dialog } from "./shared";

export function filterCaption(book, selected) {
  if (!selected?.length) return "Alle kategorier";
  if (selected.length === 1) return book.labels[selected[0]];
  if (selected.length === book.categories.length - 1) {
    const omitted = book.categories.find((key) => !selected.includes(key));
    return "Alle undtagen " + book.labels[omitted];
  }
  return selected.length + " kategorier";
}

export function CategoryFilter({ book, selected, change }) {
  const [open, setOpen] = useState(false);
  const caption = filterCaption(book, selected);
  return (
    <>
      <button
        type="button"
        className="categoryTrigger trendFilter"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={"Filtrér kategorier, " + caption}
        title={caption}
        data-filtered={!!selected?.length}
        onClick={() => setOpen(true)}
      >
        {selected?.length === 1 ? (
          <CategoryIcon appearance={categoryStyle(book, selected[0])} />
        ) : (
          <ListFilter size={17} />
        )}
        <span>{caption}</span>
        <ChevronDown size={16} />
      </button>
      {open && (
        <FilterDialog
          book={book}
          initial={selected?.length ? selected : book.categories}
          close={() => setOpen(false)}
          apply={(keys) => {
            setOpen(false);
            change(keys.length === book.categories.length ? [] : keys);
          }}
        />
      )}
    </>
  );
}

function FilterDialog({ book, initial, apply, close }) {
  const [chosen, setChosen] = useState(() => new Set(initial));
  const [query, setQuery] = useState("");
  const search = query.trim().toLocaleLowerCase("da-DK");
  const options = book.categories.filter((key) =>
    book.labels[key].toLocaleLowerCase("da-DK").includes(search),
  );
  function toggle(key) {
    const next = new Set(chosen);
    if (!next.delete(key)) next.add(key);
    setChosen(next);
  }
  return (
    <Dialog title="Filtrér kategorier" variant="categoryDialog" close={close}>
      <div className="categorySearch">
        <Search size={17} />
        <input
          type="search"
          aria-label="Søg i kategorier"
          placeholder="Søg i kategorier"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <div className="filterChoices">
        <button
          className="plain"
          onClick={() => setChosen(new Set(book.categories))}
        >
          Vælg alle
        </button>
        <button className="plain" onClick={() => setChosen(new Set())}>
          Fravælg alle
        </button>
        <small aria-live="polite">
          {chosen.size} af {book.categories.length} valgt
        </small>
      </div>
      <div className="categoryOptions trendOptions">
        {options.map((key) => (
          <div key={key}>
            <label>
              <input
                type="checkbox"
                checked={chosen.has(key)}
                onChange={() => toggle(key)}
              />
              <CategoryIcon appearance={categoryStyle(book, key)} />
              <span>{book.labels[key]}</span>
            </label>
            <button
              type="button"
              className="plain"
              aria-label={"Vælg kun " + book.labels[key]}
              onClick={() => setChosen(new Set([key]))}
            >
              Kun
            </button>
          </div>
        ))}
        {!options.length && <p>Ingen kategorier fundet.</p>}
      </div>
      <button
        className="dark block"
        disabled={!chosen.size}
        onClick={() => apply([...chosen])}
      >
        Vis{" "}
        {chosen.size === book.categories.length
          ? "alle kategorier"
          : chosen.size === 1
            ? "1 kategori"
            : chosen.size + " kategorier"}
      </button>
    </Dialog>
  );
}
