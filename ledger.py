"""Bank-specific parsing and household ledger. All stored amounts are integer øre."""

import calendar
import csv
import hashlib
import io
import os
import re
import sqlite3
from collections import Counter, defaultdict
from contextlib import contextmanager
from datetime import date, datetime
from pathlib import Path
from statistics import median

import pdfplumber

from categories import (
    DEFAULTS,
    category_styles,
    get_rules,
    initialize,
    labels,
    matching_rule,
)

RULES = {
    "Groceries": r"\b(netto\b|rema\s*1000|lidl|foetex|føtex|meny|bilka|coop|365\b|kvickly|superbrugsen|dagli.brugsen|spar\b|nemlig|7-eleven)|slagter",
    "Dining & takeaway": r"\b(bk |infoteria|joe the juice|mcd|sunset|bones |flammen|dej |saigon|restaurant|cafe|café|wolt|just.?eat)|pizz|churros|sushi",
    "Transport": r"brobizz|dsb |voi dk|shell |clever a/s|motoropkrævning|bike.?shop|rejsekort|easypark|circle k|ok benzin",
    "Home & utilities": r"jysk |grundejerforening|vindstød|fjernv|harald nyborg|nettolager|soestrene grene|ikea|andel energi|bauhaus|hofor",
    "Shopping": r"sportsmaster|skoringen|bestseller|menswear|nordform|pilgrim|pakke.dk|proshop|amazon|zalando|magasin|elgiganten",
    "Kids & toys": r"coolshop|oenskeboern|^br |lege(byen|kaeden)|baby.?sam",
    "Health & care": r"matas|normal danmark|louis nielsen|apotek|tandlæge",
    "Leisure": r"ticketmaster|legeland|museum|teater|nordisk film|biograf",
    "Subscriptions": r"apple.com/bill|spotify|netflix|youtube|disneyplus|hbo max|viaplay",
    "Phone & internet": r"^mobilepay 3$|yousee|telenor|telia|hiper|oister",
    "Municipal fees": r"kommune\b",
    "Memberships": r"fag og arbejde|fagforening|a-kasse",
    "Insurance": r"forsikring|tryg\b",
    "Travel": r"airbnb|booking.com|hotel|norwegian air",
}
REPAY = re.compile(r"\b(bank norwegian|norwegian bank|noba bank)\b", re.IGNORECASE)
TRANSFER = re.compile(
    r"^(overført til|overførsel til|til konto|egen overførsel|internal transfer|nordnet|saxo bank)\b",
    re.IGNORECASE,
)


def amount(raw):
    value = raw.strip().replace(" ", "").replace("\xa0", "").replace("−", "-")
    if not re.fullmatch(r"[+-]?(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?", value):
        raise ValueError("Brug dansk talformat, f.eks. 1.234,56.")
    whole, _, fraction = value.replace(".", "").partition(",")
    return int(whole) * 100 + (-1 if value.startswith("-") else 1) * int(
        fraction.ljust(2, "0")
    )


def parse_day(s):
    for fmt in ("%d.%m.%Y", "%d-%m-%Y", "%d/%m/%Y", "%Y-%m-%d", "%d.%m.%y"):
        try:
            return datetime.strptime(s.strip(), fmt).date().isoformat()
        except ValueError:
            pass
    raise ValueError("Datoen kunne ikke læses.")


def purchase(day, description, cents, excluded=""):
    merchant = " ".join(description.split())
    if not merchant or len(merchant) > 500:
        raise ValueError("Tjek posteringernes beskrivelser.")
    merchant = re.sub(r"(?<!\d)\d{8,}(?!\d)", lambda m: "••••" + m[0][-4:], merchant)
    category = next(
        (k for k, p in RULES.items() if re.search(p, merchant, re.IGNORECASE)),
        "Uncategorised",
    )
    return {
        "day": day,
        "merchant": merchant,
        "cents": cents,
        "category": category,
        "excluded": excluded,
    }


def norwegian(data):
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        if not 1 <= len(pdf.pages) <= 60:
            raise ValueError("En faktura skal indeholde mellem 1 og 60 sider.")
        pages = [page.extract_text() for page in pdf.pages]
    header = pages[0]
    dates = re.search(r"Periode\s+(\S+)\s+-\s+(\S+)", header)
    total = re.search(
        r"Sum af transaktioner i denne periode\s+DKK\s+([-\d.,]+)", header
    )
    if "Bank Norwegian" not in header or not dates or not total:
        raise ValueError("Vælg en dansk faktura fra Bank Norwegian med læsbar tekst.")
    rows = []
    skipped = 0
    for line in "\n".join(pages).splitlines():
        match = re.match(r"^(\d\d\.\d\d\.\d{4})\s+(.+?)\s+(-?[\d.]+,\d\d)$", line)
        if not match:
            continue
        day, detail, value = match.groups()
        if re.match(r"Indbetaling\b", detail, re.IGNORECASE):
            skipped += 1
            continue
        merchant = re.split(r"\s+\d{4,8}\*+\d{4}\b", detail)[0].rstrip()
        if merchant == detail:
            merchant = detail.removesuffix(" -")
        rows.append(purchase(parse_day(day), merchant, amount(value)))
    if sum(r["cents"] for r in rows) != amount(total[1]):
        raise ValueError(
            "Posteringerne stemmer ikke med fakturaens total. Ingen posteringer er gemt."
        )
    return rows, skipped, parse_day(dates[1]), parse_day(dates[2])


def bank_csv(data):
    try:
        content = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        content = data.decode("cp1252")
    reader = csv.reader(io.StringIO(content), delimiter=";", strict=True)
    fields = [v.strip().lower() for v in next(reader, [])]
    if not {"dato", "tekst", "beløb"} <= set(fields):
        raise ValueError(
            "Brug en semikolonsepareret CSV-fil med kolonnerne Dato, Tekst og Beløb."
        )
    rows = []
    days = []
    skipped = 0
    for i, values in enumerate(reader, 2):
        if not any(v.strip() for v in values):
            continue
        if len(values) != len(fields):
            raise ValueError(f"Tjek kolonnerne i række {i}.")
        item = {k: v.strip() for k, v in zip(fields, values)}
        try:
            day = parse_day(item["dato"])
            cents = -amount(item["beløb"])
        except ValueError as ex:
            raise ValueError(f"Række {i}. {ex}") from ex
        if item.get("status", "").casefold() not in (
            "",
            "udført",
            "bogført",
            "completed",
            "booked",
        ):
            skipped += 1
            continue
        days.append(day)
        if cents <= 0:
            skipped += 1
            continue
        title = item["tekst"]
        why = (
            "Card repayment"
            if REPAY.search(title)
            else "Transfer"
            if TRANSFER.search(title)
            else ""
        )
        rows.append(purchase(day, title, cents, why))
    if not days:
        raise ValueError("Filen indeholder ingen bogførte poster.")
    return rows, skipped, min(days), max(days)


@contextmanager
def database():
    base = Path(os.environ.get("DATA_DIR", "data"))
    base.mkdir(mode=0o700, parents=True, exist_ok=True)
    db = sqlite3.connect(base / "fjord.sqlite", timeout=10)
    db.row_factory = sqlite3.Row
    try:
        db.execute("PRAGMA foreign_keys=ON")
        db.executescript("""
        CREATE TABLE IF NOT EXISTS imports(id INTEGER PRIMARY KEY AUTOINCREMENT, digest TEXT UNIQUE, source TEXT,
          account TEXT, start TEXT, end TEXT, skipped INTEGER, duplicates INTEGER, added TEXT DEFAULT CURRENT_TIMESTAMP);
        CREATE TABLE IF NOT EXISTS expenses(id INTEGER PRIMARY KEY AUTOINCREMENT, batch INTEGER REFERENCES imports(id) ON DELETE CASCADE,
          fingerprint TEXT UNIQUE, day TEXT, merchant TEXT, cents INTEGER, category TEXT, excluded TEXT);
        CREATE INDEX IF NOT EXISTS by_day ON expenses(day);
        """)
        initialize(db)
        db.execute("""CREATE TABLE IF NOT EXISTS category_styles(
          category TEXT PRIMARY KEY REFERENCES categories(key) ON UPDATE CASCADE ON DELETE CASCADE,
          icon TEXT NOT NULL, color TEXT NOT NULL)""")
        with db:
            yield db
    finally:
        db.close()


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


def parse_statement(data, account=""):
    pdf = data.startswith(b"%PDF-")
    source = "Bank Norwegian" if pdf else "CSV"
    account = source if pdf else (" ".join(account.split()) or "Budget")
    if len(account) > 60:
        raise ValueError("Kontonavnet er for langt.")
    try:
        rows, skipped, start, end = (norwegian if pdf else bank_csv)(data)
    except ValueError:
        raise
    except Exception as ex:
        raise ValueError(
            "Filen kunne ikke læses. Tjek formatet, og fjern eventuel adgangskode."
        ) from ex
    if not rows:
        raise ValueError("Filen indeholder ingen udgifter.")
    file_hash = digest(
        str((source, account.casefold(), hashlib.sha256(data).hexdigest()))
    )
    return source, account, file_hash, rows, skipped, start, end


def ingest(data, account="", save=False):
    return ingest_statements([parse_statement(data, account)], save)[0]


def ingest_statements(statements, save=False):
    # Parse before locking the ledger. A preview uses the same duplicate checks
    # as a commit, including rows from earlier files in this selection.
    with database() as db:
        db.execute("BEGIN IMMEDIATE" if save else "BEGIN")
        rules = get_rules(db)
        pending = set()
        return [
            _apply_statement(db, statement, save, rules, pending)
            for statement in statements
        ]


def _apply_statement(db, statement, save, rules, pending):
    source, account, file_hash, rows, skipped, start, end = statement
    seen = Counter()
    new = []
    known = db.execute("SELECT id FROM imports WHERE digest=?", (file_hash,)).fetchone()
    for r in rows:
        merchant = r["merchant"].casefold()
        key = (source, account.casefold(), r["day"], merchant, r["cents"])
        seen[key] += 1
        fp = digest(str((key, seen[key])))
        if (
            not known
            and fp not in pending
            and not db.execute(
                "SELECT 1 FROM expenses WHERE fingerprint=?", (fp,)
            ).fetchone()
        ):
            if rule := matching_rule(merchant, rules):
                if rule["exclude"]:
                    r["excluded"] = r["excluded"] or "Rule"
                else:
                    r["category"] = rule["category"]
            pending.add(fp)
            new.append(dict(r, fp=fp))
    dup = len(rows) - len(new)
    if save and new:
        batch = db.execute(
            "INSERT INTO imports(digest,source,account,start,end,skipped,duplicates) VALUES(?,?,?,?,?,?,?)",
            (file_hash, source, account, start, end, skipped, dup),
        ).lastrowid
        db.executemany(
            "INSERT INTO expenses(batch,fingerprint,day,merchant,cents,category,excluded) VALUES(:batch,:fp,:day,:merchant,:cents,:category,:excluded)",
            [dict(r, batch=batch) for r in new],
        )
    return {
        "account": account,
        "source": source,
        "start": start,
        "end": end,
        "skipped": skipped,
        "duplicates": dup,
        "added": len(new),
        "excluded": sum(bool(r["excluded"]) for r in new),
        "refunds": sum(r["cents"] < 0 for r in new),
        "total": sum(r["cents"] for r in new if not r["excluded"]),
        "rows": [{k: v for k, v in r.items() if k != "fp"} for r in new]
        if not save
        else [],
    }


def ledger():
    with database() as db:
        db.execute("BEGIN")
        catalog = labels(db)
        styles = category_styles(db)
        rules = get_rules(db)
        imports = [
            dict(r)
            for r in db.execute("""SELECT i.id,source,account,start,end,skipped,duplicates,added,
          count(*) AS n, sum(CASE WHEN excluded='' THEN cents ELSE 0 END) AS total,
          sum(excluded!='') AS excluded FROM imports i JOIN expenses e ON e.batch=i.id GROUP BY i.id ORDER BY i.id DESC""")
        ]
        rows = [
            dict(r)
            for r in db.execute(
                """SELECT e.*,account,source FROM expenses e JOIN imports i ON i.id=e.batch ORDER BY day DESC,e.id DESC"""
            )
        ]
    for r in rows:
        del r["fingerprint"]
    return {
        "imports": imports,
        "rows": rows,
        "categories": list(catalog),
        "labels": catalog,
        "styles": styles,
        "defaults": DEFAULTS,
        "rules": rules,
    }


def previous(month):
    d = date.fromisoformat(month + "-01")
    return date.fromordinal(d.toordinal() - 1).isoformat()[:7]


def report(month, book=None):
    if not re.fullmatch(r"\d{4}-(0[1-9]|1[012])", month):
        raise ValueError("Brug formatet ÅÅÅÅ-MM.")
    start = month + "-01"
    end = f"{month}-{calendar.monthrange(int(month[:4]), int(month[5:]))[1]:02d}"
    return {"month": month, **period_report(start, end, previous(month) + "-01", book)}


def period_report(start, end, previous_start, book=None):
    """Use inclusive dates, comparing to the immediately preceding period."""
    for day in (start, end, previous_start):
        if date.fromisoformat(day).isoformat() != day:
            raise ValueError("Ugyldig dato.")
    if not previous_start < start <= end:
        raise ValueError("Ugyldig periode.")
    book = book or ledger()
    totals = defaultdict(Counter)
    current = Counter()
    prior = Counter()
    count = 0
    for r in book["rows"]:
        if r["excluded"]:
            continue
        day, category, cents = r["day"], r["category"], r["cents"]
        if day[:4] == end[:4]:
            totals[day[:7]][category] += cents
        if start <= day <= end:
            current[category] += cents
            count += 1
        elif previous_start <= day < start:
            prior[category] += cents
    year = sorted(totals)

    def stats(cat=None):
        def net(values):
            return values[cat] if cat else sum(values.values())

        values = [net(totals[m]) for m in year]
        return {
            "total": net(current),
            "last": net(prior) if prior else None,
            "average": round(sum(values) / len(values)) if values else None,
            "median": round(median(values)) if values else None,
        }

    cats = set(current).union(prior, *totals.values())
    return dict(
        start=start,
        end=end,
        previous_start=previous_start,
        previous_end=date.fromordinal(
            date.fromisoformat(start).toordinal() - 1
        ).isoformat(),
        months=year,
        category_labels=book["labels"],
        monthly_totals={m: sum(totals[m].values()) for m in year},
        count=count,
        **stats(),
        categories={k: stats(k) for k in sorted(cats, key=lambda c: (-current[c], c))},
        coverage=[
            {k: b[k] for k in ("account", "start", "end", "source")}
            for b in book["imports"]
            if b["start"] <= end and b["end"] >= previous_start
        ],
    )
