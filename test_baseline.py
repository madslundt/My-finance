from datetime import date
from itertools import pairwise

import pytest

from ledger import period_report


def statement(start="2025-01-01", end="2026-12-31", account="A", source="CSV"):
    return {"start": start, "end": end, "account": account, "source": source}


def purchase(day, cents=10000, category="Food", excluded=""):
    return {"day": day, "cents": cents, "category": category, "excluded": excluded}


def estimate(rows, imports=None, start="2026-01-01", end="2026-01-17", mode="months"):
    book = {
        "rows": rows,
        "imports": imports if imports is not None else [statement()],
        "labels": {},
    }
    return period_report(start, end, "2023-01-01", book, baseline=mode)["baseline"]


def test_partial_month_uses_only_historical_prefixes_and_matching_categories():
    rows = []
    for m in range(1, 13):
        rows.extend(
            [
                purchase(f"2025-{m:02}-01"),
                purchase(f"2025-{m:02}-17", -2501, "Returns"),
                purchase(f"2025-{m:02}-18", 500000),
                purchase(f"2025-{m:02}-15", 90000, excluded="Manual"),
            ]
        )
    history = estimate(rows)
    assert history["total"] == 7499
    assert history["categories"] == {"Food": 10000, "Returns": -2501}
    assert history["series"] == [10000] * 16 + [7499]
    assert (
        estimate(rows + [purchase("2026-01-01", 100000), purchase("2026-02-01")])
        == history
    )
    samples = history["segments"][0]["samples"]
    assert len(samples) == 12
    assert all(s["end"].endswith("-17") for s in samples)
    assert sum(s["weight"] for s in samples) == pytest.approx(1)
    assert samples[0]["weight"] > samples[1]["weight"]
    assert samples[-1]["weight"] > samples[-2]["weight"]


@pytest.mark.parametrize("extreme", [5000000, -5000000])
def test_one_unusual_month_does_not_determine_typical_spending(extreme):
    rows = [purchase(f"2025-{m:02}-02", m * 100 + 9000) for m in range(1, 12)]
    result = estimate(rows + [purchase("2025-12-02", extreme, "Travel")])
    assert 9300 < result["total"] < 10000
    assert abs(result["categories"]["Travel"]) < 5
    assert result["total"] == sum(result["categories"].values()) == result["series"][-1]


def test_account_gaps_are_skipped_and_bank_files_extend_the_same_account():
    imports = [
        statement("2025-09-01", "2025-10-10"),
        statement("2025-10-11", "2026-01-16", "a", "Danske Bank"),
        statement("2025-09-01", "2025-11-07", "B"),
        statement("2025-11-09", "2026-01-17", "B"),
    ]
    rows = [purchase(f"2025-{m:02}-01") for m in range(9, 13)]
    result = estimate(rows, imports)
    assert not result["complete"]
    assert result["total"] == 10000
    assert [s["start"] for s in result["segments"][0]["samples"]] == [
        "2025-12-01",
        "2025-10-01",
        "2025-09-01",
    ]
    imports[1]["end"] = "2026-01-17"
    assert estimate(rows, imports)["complete"]
    imports[0]["start"] = "2025-09-02"
    assert estimate(rows, imports)["total"] is None
    assert estimate(rows, [])["total"] is None
    assert estimate([], imports=[statement()])["total"] is None
    assert estimate(rows, mode="all")["total"] is None


def test_quarter_and_year_use_a_fixed_history_and_respect_leap_days():
    rows = [purchase(f"2023-{m:02}-01", 123) for m in range(1, 13)]
    rows += [purchase("2023-12-31", 1, "Travel"), purchase("2024-01-01", 989898)]
    for end, length in [("2024-03-17", 77), ("2024-12-31", 366)]:
        result = estimate(rows, [statement("2023-01-01")], "2024-01-01", end)
        assert len(result["series"]) == length
        assert result["series"][59] == 246
        assert all(
            s["end"] < "2024-01-01"
            for segment in result["segments"]
            for s in segment["samples"]
        )
        assert result["total"] == sum(result["categories"].values())
        assert result["total"] == pytest.approx(123 * len(result["segments"]), abs=2)


def test_custom_ranges_are_weekday_aligned_and_do_not_overlap():
    result = estimate([purchase("2025-12-18")], end="2026-01-09", mode="days")
    samples = result["segments"][0]["samples"]
    assert samples[0]["start"] == "2025-12-18"
    assert samples[0]["end"] == "2025-12-26"
    for newer, older in pairwise(samples):
        assert older["end"] < newer["start"]
        assert date.fromisoformat(older["start"]).weekday() == 3
    assert len(result["series"]) == 9
    assert 0 < result["total"] < 10000


def test_history_is_limited_and_invalid_month_ranges_are_rejected():
    rows = [purchase("2025-03-01")]
    result = estimate(rows, [statement("2019-01-01")])
    assert len(result["segments"][0]["samples"]) == 24
    with pytest.raises(ValueError):
        estimate(rows, start="2026-01-02")
    with pytest.raises(ValueError):
        estimate(rows, end="2027-01-01")


def test_one_recent_month_cannot_outweigh_all_older_history_after_a_gap():
    imports = [statement("2024-01-01", "2024-02-29"), statement("2025-12-01")]
    rows = [
        purchase("2024-01-01"),
        purchase("2024-02-01"),
        purchase("2025-12-01", 12000),
    ]
    result = estimate(rows, imports)
    assert result["total"] == 11000
    assert result["segments"][0]["samples"][0]["weight"] == 0.5


def test_goal_medians_count_quiet_months_refunds_and_only_full_coverage():
    from baseline import goal_history

    book = {
        "imports": [statement(), statement("2025-08-02", "2026-04-04", account="B")],
        "categories": ["Food", "Rare", "Uncategorised"],
        "rows": [
            purchase("2025-08-12", 99999),  # partial
            purchase("2025-09-01", 99999),  # older than six covered months
            purchase("2025-10-12", 20000),
            purchase("2025-10-13", -5000),
            purchase("2025-11-02", 30000),
            purchase("2025-12-12", 50000),
            purchase("2026-01-21", 100000, excluded="Manual"),
            purchase("2026-02-12", 16000, "Rare"),
            purchase("2026-04-01", 99999),  # still open
        ]
        + [purchase(f"2026-0{m}-01", 10000, "Uncategorised") for m in range(1, 4)],
    }
    history = goal_history(book, {}, date(2026, 4, 5))
    assert history["months"] == [
        "2025-10",
        "2025-11",
        "2025-12",
        "2026-01",
        "2026-02",
        "2026-03",
    ]
    assert history["medians"] == {"Food": 7500}
    book["imports"][1]["start"] = "2025-10-02"
    assert not goal_history(book, {}, date(2026, 4, 5))["medians"]
