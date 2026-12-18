"""Estimate typical net spending from comparable, covered history."""

from calendar import monthrange
from collections import Counter, defaultdict
from datetime import date, timedelta
from math import floor
from statistics import median
from typing import Literal

BaselineMode = Literal["months", "days", "all"]
MIN_SAMPLES = 3


def _coverage(imports, file_sources):
    # A linked bank account can continue a history started with file imports.
    accounts = defaultdict(list)
    for item in sorted(imports, key=lambda f: f["start"]):
        source = file_sources.get(item["source"], item["source"])
        spans = accounts[source, item["account"].casefold()]
        start = date.fromisoformat(item["start"]).toordinal()
        end = date.fromisoformat(item["end"]).toordinal()
        if spans and start <= spans[-1][1] + 1:
            spans[-1] = spans[-1][0], max(end, spans[-1][1])
        else:
            spans.append((start, end))

    def covered(first, last):
        return bool(accounts) and all(
            any(a <= first.toordinal() and b >= last.toordinal() for a, b in spans)
            for spans in accounts.values()
        )

    return covered


def _month(first, offset):
    year, m = divmod(first.year * 12 + first.month - 1 + offset, 12)
    return date(year, m + 1, 1)


def _month_end(first):
    return first.replace(day=monthrange(first.year, first.month)[1])


def goal_history(book, file_sources, today):
    """Use up to six covered, finished months from the past year."""
    covered = _coverage(book["imports"], file_sources)
    months = {}
    for age in range(1, 13):
        first = _month(today, -age)
        if covered(first, _month_end(first)):
            months[first.isoformat()[:7]] = Counter()
            if len(months) == 6:
                break
    for row in book["rows"]:
        month = row["day"][:7]
        if month in months and not row["excluded"]:
            months[month][row["category"]] += row["cents"]

    medians = {}
    for category in book["categories"]:
        # Count quiet months as zero, but don't project one-off purchases.
        values = [totals[category] for totals in months.values()]
        if category != "Uncategorised" and sum(v > 0 for v in values) >= MIN_SAMPLES:
            typical = round(median(values))
            if typical > 0:
                medians[category] = typical
    return {"months": sorted(months), "medians": medians}


def _windows(start, end, mode):
    if mode == "months":
        if (
            start.day != 1
            or (end.year - start.year) * 12 + end.month - start.month >= 12
        ):
            raise ValueError("Vælg op til 12 måneder fra den første i måneden.")
        # Freeze the history at the start of the entire selection, even for
        # estimates of its later months. Match a partial final month by day.
        target = start
        while target <= end:
            last = min(_month_end(target), end)
            full = last == _month_end(target)
            windows = []
            for age in range(1, 25):
                if start.year * 12 + start.month - 1 - age < 12:
                    break
                first = _month(start, -age)
                through = _month_end(first)
                if not full:
                    through = first.replace(day=min(last.day, through.day))
                weight = 2 ** (-age / 6) * (3 if first.month == target.month else 1)
                windows.append((first, through, weight))
            yield target, last, windows
            if last == end:
                break
            target = _month(target, 1)
    elif mode == "days":
        # Step by whole weeks so weekends and weekdays match, without overlap.
        stride = ((end - start).days // 7 + 1) * 7
        windows = []
        for age in range(1, 25):
            days = age * stride
            if days >= start.toordinal() or days > 730:
                break
            delta = timedelta(days=days)
            windows.append((start - delta, end - delta, 2 ** (-age / 6)))
        yield start, end, windows


def _weights(samples):
    # Downweight entire unusual windows so categories, shops and daily totals
    # retain the same mix. A single extreme bill must have bounded influence.
    totals = [s["total"] for s in samples]
    center = median(totals)
    deviations = [abs(total - center) for total in totals]
    mad = median(deviations)
    limit = max(3 * mad, abs(center) * 0.25, 1)
    # Sparse short windows can legitimately have a median of zero.
    if not center and not mad and any(deviations):
        limit = median(d for d in deviations if d)
    for sample, distance in zip(samples, deviations):
        if distance > limit:
            sample["weight"] *= (limit / distance) ** 2
    # Gaps or the seasonal boost can otherwise give one month a majority.
    strongest = max(samples, key=lambda s: s["weight"])
    others = sum(s["weight"] for s in samples if s is not strongest)
    strongest["weight"] = min(strongest["weight"], others)
    total_weight = strongest["weight"] + others
    for sample in samples:
        sample["weight"] /= total_weight


def _round_categories(values, total):
    # Distribute fractional øre so the breakdown adds up to the chart endpoint.
    result = {key: floor(value) for key, value in values.items()}
    remainder = total - sum(result.values())
    for key in sorted(values, key=lambda k: result[k] - values[k])[:remainder]:
        result[key] += 1
    return result


def historical_baseline(book, start, end, mode, file_sources, selected=None):
    cutoff = start
    start, end = date.fromisoformat(start), date.fromisoformat(end)
    covered = _coverage(book["imports"], file_sources)
    result = {
        "mode": mode,
        "complete": covered(start, end),
        "total": None,
        "segments": [],
    }
    if mode == "all":
        return result

    by_day = defaultdict(Counter)
    for row in book["rows"]:
        if not row["excluded"] and row["day"] < cutoff:
            values = by_day[date.fromisoformat(row["day"])]
            if not selected or row["category"] in selected:
                values[row["category"]] += row["cents"]

    categories = Counter()
    daily = Counter()
    segments = []
    for target, last, windows in _windows(start, end, mode):
        samples = []
        has_activity = False
        for first, through, weight in windows:
            if not covered(first, through):
                continue
            values = []
            for day in range(first.toordinal(), through.toordinal() + 1):
                activity = by_day.get(date.fromordinal(day))
                has_activity |= activity is not None
                values.append(activity or {})
            samples.append(
                {
                    "start": first.isoformat(),
                    "end": through.isoformat(),
                    "weight": weight,
                    "total": sum(sum(v.values()) for v in values),
                    "values": values,
                }
            )
        # A covered quiet period contributes zero, but dates alone are not
        # evidence of a spending history if every window is empty.
        if len(samples) < MIN_SAMPLES or not has_activity:
            return result
        _weights(samples)
        for sample in samples:
            for offset, values in enumerate(sample.pop("values")):
                # Fold days 29–31 into the last day of a shorter target month.
                day = (target - start).days + min(offset, (last - target).days)
                for category, cents in values.items():
                    value = sample["weight"] * cents
                    daily[day] += value
                    categories[category] += value
        segments.append(
            {"start": target.isoformat(), "end": last.isoformat(), "samples": samples}
        )

    balance = 0
    series = []
    for day in range((end - start).days + 1):
        balance += daily[day]
        series.append(round(balance))
    return dict(
        result,
        total=series[-1],
        series=series,
        segments=segments,
        categories=_round_categories(categories, series[-1]),
    )
