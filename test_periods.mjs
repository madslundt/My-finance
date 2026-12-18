import test from "node:test";
import assert from "node:assert/strict";
import {
  calendarPeriod,
  isoWeekNumber,
  lastMonths,
  shift,
  periodParams,
  wholePeriod,
} from "./src/periods.js";

test("rolling periods use complete months and step by their full span", () => {
  const year = lastMonths(12, "2024-03-15");
  assert.deepEqual(periodParams(year), {
    start: "2023-03-01",
    end: "2024-02-29",
    previous_start: "2022-03-01",
  });
  assert.equal(shift(year, -1).end, "2023-02-28");
  assert.deepEqual(shift(shift(year, -1), 1), year);
  assert.deepEqual(periodParams(lastMonths(3, "2026-02-01")), {
    start: "2025-11-01",
    end: "2026-01-31",
    previous_start: "2025-08-01",
  });
});

test("comparison offsets move the entire selection independently", () => {
  const selection = lastMonths(12, "2026-12-17");
  for (const [mode, previous_start, previous_end] of [
    ["week", "2025-11-24", "2026-11-23"],
    ["month", "2025-11-01", "2026-10-31"],
    ["quarter", "2025-09-01", "2026-08-31"],
    ["year", "2024-12-01", "2025-11-30"],
  ]) {
    assert.deepEqual(periodParams(selection, mode), {
      start: "2025-12-01",
      end: "2026-11-30",
      previous_start,
      previous_end,
    });
  }
});

test("calendar shifts preserve complete months, clamp single dates and keep weeks intact", () => {
  const feb = calendarPeriod("month", "2025-02-10");
  assert.equal(periodParams(feb, "year").previous_end, "2024-02-29");
  assert.equal(periodParams(feb, "month").previous_end, "2025-01-31");
  const day = { kind: "custom", start: "2024-03-31", end: "2024-03-31" };
  assert.equal(periodParams(day, "month").previous_start, "2024-02-29");
  assert.equal(periodParams(day, "month").previous_end, "2024-02-29");
  const week = calendarPeriod("week", "2025-03-31");
  assert.equal(periodParams(week, "month").previous_end, "2025-03-06");
});

test("weeks start Monday across New Year and the DST change", () => {
  assert.deepEqual(calendarPeriod("week", "2026-01-01"), {
    kind: "week",
    start: "2025-12-29",
    end: "2026-01-04",
  });
  assert.equal(
    shift(calendarPeriod("week", "2026-03-29"), 1).start,
    "2026-03-30",
  );
});
test("ISO week numbers handle partial weeks and New Year", () => {
  assert.equal(isoWeekNumber("2025-12-29"), 1);
  assert.equal(isoWeekNumber("2026-01-04"), 1);
  assert.equal(isoWeekNumber("2026-12-18"), 51);
  assert.equal(isoWeekNumber("2027-01-01"), 53);
  assert.equal(isoWeekNumber("2027-01-04"), 1);
});
test("calendar periods use complete previous months, quarters and years", () => {
  assert.deepEqual(periodParams(calendarPeriod("month", "2024-02-20")), {
    start: "2024-02-01",
    end: "2024-02-29",
    previous_start: "2024-01-01",
  });
  assert.deepEqual(periodParams(calendarPeriod("quarter", "2026-02-04")), {
    start: "2026-01-01",
    end: "2026-03-31",
    previous_start: "2025-10-01",
  });
  assert.equal(calendarPeriod("year", "2026-05-02", -1).end, "2025-12-31");
});
test("custom periods count both ends and compare the same number of days", () => {
  const all = wholePeriod([{ day: "2026-11-02" }, { day: "2026-10-31" }]);
  assert.deepEqual(shift(all, -1), {
    kind: "custom",
    start: "2026-10-28",
    end: "2026-10-30",
  });
  assert.equal(
    periodParams({ kind: "custom", start: "2026-12-31", end: "2026-12-31" })
      .previous_start,
    "2026-12-30",
  );
});
