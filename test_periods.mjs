import test from "node:test";
import assert from "node:assert/strict";
import {
  calendarPeriod,
  shift,
  periodParams,
  wholePeriod,
} from "./src/periods.js";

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
