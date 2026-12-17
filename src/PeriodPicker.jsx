import { useState } from "react";
import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Check,
} from "lucide-react";
import { Dialog, monthName } from "./shared";
import {
  calendarPeriod,
  lastMonths,
  periodLabel,
  shift,
  today,
  wholePeriod,
} from "./periods";

function PeriodDialog({ period, change, close, rows }) {
  const [start, setStart] = useState(period.start);
  const [end, setEnd] = useState(period.end);
  const now = today();
  const shortcuts = [
    ["Denne uge", calendarPeriod("week", now)],
    ["Sidste uge", calendarPeriod("week", now, -1)],
    ["Denne måned", calendarPeriod("month", now)],
    ["Sidste måned", calendarPeriod("month", now, -1)],
    ["Dette kvartal", calendarPeriod("quarter", now)],
    ["Sidste kvartal", calendarPeriod("quarter", now, -1)],
    ["Dette år", calendarPeriod("year", now)],
    ["Sidste år", calendarPeriod("year", now, -1)],
    ["Seneste 3 måneder", lastMonths(3, now)],
    ["Seneste 12 måneder", lastMonths(12, now)],
  ];
  const months = [...new Set(rows.map((r) => r.day.slice(0, 7)))];
  const invalid =
    !start || !end || start > end || start < "1000-01-01" || end > "9999-12-31";
  return (
    <Dialog title="Vælg periode" variant="periodDialog" close={close}>
      <div className="presets">
        {shortcuts.map(([title, p]) => {
          const active =
            p.kind === period.kind &&
            p.start === period.start &&
            p.end === period.end;
          return (
            <button key={title} aria-pressed={active} onClick={() => change(p)}>
              {title}
              {active && <Check size={16} />}
            </button>
          );
        })}
      </div>
      <div className="jump">
        <select
          aria-label="Gå til måned"
          value=""
          onChange={(e) =>
            change(calendarPeriod("month", e.target.value + "-01"))
          }
        >
          <option disabled value="">
            Gå til måned
          </option>
          {months.map((m) => (
            <option key={m} value={m}>
              {monthName(m)}
            </option>
          ))}
        </select>
        <button onClick={() => change(wholePeriod(rows))}>Alle datoer</button>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!invalid) change({ kind: "custom", start, end });
        }}
      >
        <h3>Valgfri periode</h3>
        <div className="dates">
          <label>
            Fra
            <input
              required
              type="date"
              min="1000-01-01"
              max="9999-12-31"
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </label>
          <label>
            Til og med
            <input
              required
              type="date"
              min="1000-01-01"
              max="9999-12-31"
              value={end}
              onChange={(e) => setEnd(e.target.value)}
            />
          </label>
        </div>
        {invalid && (
          <small role="alert">
            Vælg en gyldig start- og slutdato i kronologisk rækkefølge.
          </small>
        )}
        <button type="submit" className="dark block" disabled={invalid}>
          Vis periode
        </button>
      </form>
    </Dialog>
  );
}
export function PeriodPicker({ period, rows, change }) {
  const [open, setOpen] = useState(false);
  const label = periodLabel(period);
  return (
    <div className="picker">
      <button
        className="square"
        aria-label="Forrige periode"
        disabled={period.kind === "all" || period.start < "1001-01-01"}
        onClick={() => change(shift(period, -1))}
      >
        <ChevronLeft size={20} />
      </button>
      <button
        className="periodButton"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <CalendarDays size={17} />
        <span>{label}</span>
        <ChevronDown size={16} />
      </button>
      <button
        className="square"
        aria-label="Næste periode"
        disabled={period.kind === "all" || period.end >= "9999-01-01"}
        onClick={() => change(shift(period, 1))}
      >
        <ChevronRight size={20} />
      </button>
      {open && (
        <PeriodDialog
          {...{ period, rows }}
          close={() => setOpen(false)}
          change={(p) => {
            setOpen(false);
            change(p);
          }}
        />
      )}
    </div>
  );
}
