"""Household ledger. Expenses use øre and investments use hundredths of the row currency."""

import calendar
import csv
import hashlib
import io
import json
import os
import re
import sqlite3
from collections import Counter, defaultdict
from contextlib import contextmanager
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from statistics import median

import pdfplumber

from baseline import historical_baseline
from categories import (
    DEFAULTS,
    category_goals,
    category_styles,
    get_rules,
    initialize,
    labels,
    matching_rule,
)
from merchants import builtin_category

REPAY = re.compile(r"\b(bank norwegian|norwegian bank|noba bank)\b", re.IGNORECASE)
TRANSFER = re.compile(
    r"^(overført til|overførsel til|transf\. t|til konto|egen overførsel|internal transfer|nordnet|saxo bank)\b",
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
    return {
        "day": day,
        "merchant": merchant,
        "cents": cents,
        "category": builtin_category(merchant),
        "excluded": excluded,
    }


def norwegian_merchant(detail):
    merchant = re.split(r"\s+\d{4,8}\*+\d{4}\b", detail)[0].rstrip()
    return merchant.removesuffix(" -") if merchant == detail else merchant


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
        rows.append(purchase(parse_day(day), norwegian_merchant(detail), amount(value)))
    if sum(r["cents"] for r in rows) != amount(total[1]):
        raise ValueError(
            "Posteringerne stemmer ikke med fakturaens total. Ingen posteringer er gemt."
        )
    return rows, skipped, parse_day(dates[1]), parse_day(dates[2])


TO_ACCOUNT = re.compile(
    r"(?:(?:overført |overførsel )?til(?: konto)?|transf\. t|(?:internal )?transfer to|to)"
    r"(?:\s*:\s*|\s+)(.+)",
    re.IGNORECASE,
)
FROM_ACCOUNT = re.compile(
    r"(?:(?:overført |overførsel )?fra(?: konto)?|transf\. f|(?:internal )?transfer from|from)"
    r"(?:\s*:\s*|\s+)(.+)",
    re.IGNORECASE,
)


def transfer_key(account, row):
    """Both bookings must independently identify the same sender and recipient."""
    incoming = "credit" in row
    if "peer" in row:  # A structured bank identifier takes priority over free text.
        peer = row["peer"]
    else:
        pattern = FROM_ACCOUNT if incoming else TO_ACCOUNT
        match = pattern.fullmatch(row["title"] if incoming else row["merchant"])
        peer = match[1] if match else None
        if peer and re.search(r"[•*]|xxxx|^\d{1,4}$", peer, re.IGNORECASE):
            return None
    if not peer or peer.casefold() == account.casefold():
        return None
    sender, recipient = (peer, account) if incoming else (account, peer)
    cents = row["credit"] if incoming else row["cents"]
    return digest(str((row["day"], cents, sender.casefold(), recipient.casefold())))


def bank_credit(day, title, cents):
    # Never put incoming bank payments in expenses or send their text to the UI.
    return {"day": day, "credit": cents, "title": " ".join(title.split()).casefold()}


def bank_purchase(day, title, cents):
    why = (
        "Card repayment"
        if REPAY.search(title)
        else "Transfer"
        if TRANSFER.search(title)
        else ""
    )
    return purchase(day, title, cents, why)


NORDNET_KINDS = {
    "købt": "buy",
    "køb": "buy",
    "salg": "sell",
    "solgt": "sell",
    "afgift": "fee",
    "kurtage": "fee",
    "gebyr": "fee",
    "indbetaling": "deposit",
    "indskud": "deposit",
    "indsættelse": "deposit",
    "udbetaling": "withdrawal",
    "hævning": "withdrawal",
    "udb.": "dividend",
    "udb": "dividend",
    "udbytte": "dividend",
    "udbytteskat": "tax",
    "kupskat": "tax",
    "kildeskat": "tax",
    "rente": "interest",
    "renter": "interest",
    "rentetilskrivning": "interest",
    "kreditrente": "interest",
    "depotrente": "interest",
    "debitrente": "interest",
    "renteindtægt": "interest",
    "renteindtægter": "interest",
    "renteudgift": "interest",
    "renteudgifter": "interest",
    "indlånsrente": "interest",
    "overbelåningsrente": "interest",
}


def depot_identity(raw):
    depot = " ".join(raw.split())
    if not depot or len(depot) > 60:
        raise ValueError("Tjek depotnummeret.")
    label = re.sub(r"\d{5,}", lambda m: "••••" + m[0][-4:], depot)
    return digest("Nordnet:" + depot.casefold()), label


def decimal_value(raw):
    # Quantities and prices can have more precision than cash amounts.
    value = raw.strip().replace(" ", "").replace("\xa0", "").replace("−", "-")
    if len(value) > 40 or not re.fullmatch(
        r"[+-]?(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d+)?", value
    ):
        raise ValueError("Tjek talformatet.")
    decimal = Decimal(value.replace(".", "").replace(",", "."))
    return (
        format(decimal, "f").rstrip("0").rstrip(".")
        if decimal.as_tuple().exponent < 0
        else str(decimal)
    )


def investment_amount(raw):
    cents = amount(raw)
    if abs(cents) > 9_007_199_254_740_991:
        raise ValueError("Beløbet er for stort.")
    return cents


def holdings_csv(reader, fields, filename, depot_number, snapshot_date):
    # The Danish Aktietabel has neither a date nor a depot column.
    match = re.search(
        r"Nordnet\s+kontonummer\s+([0-9]+)\s*,\s*(\d{4}-\d{2}-\d{2})(?:\s*\(\d+\))?\.csv$",
        filename,
        re.IGNORECASE,
    )
    if match:
        depot_number, snapshot_date = match.groups()
    if not re.fullmatch(r"[0-9]{1,30}", depot_number) or not snapshot_date:
        raise ValueError(
            "Angiv depotnummer og dato, eller brug Nordnets oprindelige filnavn."
        )
    day = parse_day(snapshot_date)
    depot, label = depot_identity(depot_number)
    required = (
        "navn",
        "valuta",
        "antal",
        "gak",
        "seneste kurs",
        "værdi dkk",
        "afkast dkk",
        "isin",
    )
    if any(fields.count(k) != 1 for k in required):
        raise ValueError("Tjek kolonnerne i Nordnets aktietabel.")
    rows = []
    seen = set()
    for number, values in enumerate(reader, 2):
        if not any(v.strip() for v in values):
            continue
        if len(values) != len(fields):
            raise ValueError(f"Tjek kolonnerne i række {number}.")
        item = {k: v.strip() for k, v in zip(fields, values)}
        isin = item["isin"].upper()
        currency = item["valuta"].upper()
        market = item.get("market", "")
        if not item["navn"] or not isin or not re.fullmatch("[A-Z]{3}", currency):
            raise ValueError(f"Tjek navn, ISIN og valuta i række {number}.")
        if (isin, market) in seen:
            raise ValueError(
                f"Samme ISIN og marked optræder flere gange i række {number}."
            )
        seen.add((isin, market))
        try:
            cents = investment_amount(item["værdi dkk"])
            details = {
                "isin": isin,
                "market": market,
                "price_currency": currency,
                "quantity": decimal_value(item["antal"]),
                "average": decimal_value(item["gak"]),
                "price": decimal_value(item["seneste kurs"]),
                "gain": investment_amount(item["afkast dkk"]),
            }
            for field, key in (
                ("i dag %", "today_pct"),
                ("ureal.afkast %", "gain_pct"),
                ("værdi", "local_value"),
                ("belåningsværdi dkk", "loan_value"),
            ):
                if item.get(field):
                    details[key] = decimal_value(item[field].removesuffix("%"))
        except ValueError as ex:
            raise ValueError(f"Række {number}. {ex}") from ex
        row = {
            "depot": depot,
            "account": label,
            "kind": "holding",
            "day": day,
            "instrument": item["navn"],
            "currency": "DKK",
            "cents": cents,
            "details": details,
        }
        row["fp"] = digest(json.dumps(row, sort_keys=True))
        rows.append(row)
    if not rows:
        raise ValueError("Aktietabellen indeholder ingen beholdninger.")
    return rows, 0, day, day


def transaction_details(item, fields, values):
    details = {"type": item["transaktionstype"]}
    for field, key in (
        ("isin", "isin"),
        ("handelsdag", "trade_day"),
        ("valørdag", "settlement_day"),
        ("makuleringsdato", "cancelled_day"),
    ):
        if item.get(field):
            details[key] = item[field]
    if item.get("transaktionstekst"):
        details["description"] = re.sub(
            r"\d{8,}", lambda m: "••••" + m[0][-4:], item["transaktionstekst"]
        )
    for field, key in (
        ("antal", "quantity"),
        ("kurs", "price"),
        ("saldo", "balance"),
        ("totalt antal", "shares"),
        ("vekslingskurs", "exchange_rate"),
        ("rente", "interest"),
        ("oprindelig rente", "original_interest"),
        ("middelkurs", "mid_price"),
        ("samlede afgifter", "fees"),
        ("kurtage", "commission"),
        ("indkøbsværdi", "cost"),
        ("resultat", "result"),
    ):
        if not item.get(field):
            continue
        details[key] = decimal_value(item[field])
        i = fields.index(field) + 1
        if i < len(fields) and fields[i] == "valuta" and values[i].strip():
            details[key + "_currency"] = values[i].strip().upper()
    return details


def nordnet_csv(reader, fields):
    required = {"depot", "transaktionstype", "beløb"}
    day_field = next(
        (k for k in ("bogføringsdag", "bogføringsdato", "dato") if k in fields), None
    )
    if not day_field or any(fields.count(k) != 1 for k in required | {day_field}):
        raise ValueError(
            "Tjek Nordnet-filens kolonner for dato, depot, transaktionstype og beløb."
        )
    # Nordnet repeats Valuta. Only the one paired with Beløb describes the cash movement.
    amount_index = fields.index("beløb")
    currency_index = amount_index + 1
    if fields[currency_index : currency_index + 1] != ["valuta"]:
        if fields.count("valuta") != 1:
            raise ValueError("Nordnet-filen skal have Valuta ved siden af Beløb.")
        currency_index = fields.index("valuta")

    rows = []
    skipped = 0
    occurrences = Counter()
    for number, values in enumerate(reader, 2):
        if not any(v.strip() for v in values):
            continue
        if len(values) != len(fields):
            raise ValueError(f"Tjek kolonnerne i række {number}.")
        item = {k: v.strip() for k, v in zip(fields, values)}
        kind = re.sub(r"^(mak\.|makuleret)\s+", "", item["transaktionstype"].casefold())
        kind = NORDNET_KINDS.get(kind.removesuffix(" korr."), "other")
        if not item["transaktionstype"]:
            raise ValueError(f"Tjek transaktionstype i række {number}.")
        if kind == "other" and not item["beløb"]:
            skipped += 1
            continue
        currency = values[currency_index].strip().upper()
        if not re.fullmatch("[A-Z]{3}", currency):
            raise ValueError(f"Tjek valuta i række {number}.")
        try:
            day = parse_day(item[day_field])
            cents = investment_amount(item["beløb"])
            depot_key, label = depot_identity(item["depot"])
            metadata = transaction_details(item, fields, values)
        except ValueError as ex:
            raise ValueError(f"Række {number}. {ex}") from ex
        instrument = (
            item.get("værdipapir")
            or item.get("værdipapirer")
            or item.get("ticker")
            or item.get("isin")
            or ""
        )
        if item.get("id"):
            key = (depot_key, item["id"], kind)
        else:
            details = (
                depot_key,
                day,
                kind,
                currency,
                cents,
                item.get("isin") or instrument,
            )
            occurrences[details] += 1
            key = (*details, occurrences[details])
        rows.append(
            {
                "fp": digest(str(key)),
                "depot": depot_key,
                "account": label,
                "day": day,
                "kind": kind,
                "instrument": instrument[:160],
                "details": metadata,
                "currency": currency,
                "cents": cents,
            }
        )
    if not rows:
        raise ValueError("Ingen transaktioner med beløb i Nordnet-filen.")
    days = [r["day"] for r in rows]
    return rows, skipped, min(days), max(days)


def read_csv(data, filename, depot_number, snapshot_date):
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        content = data.decode("utf-16")
    elif b"\x00" in data[:64]:
        content = data.decode("utf-16-le")
    else:
        try:
            content = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            content = data.decode("cp1252")
    header = content.partition("\n")[0].partition("\r")[0]
    delimiter = max(("\t", ";", ","), key=header.count)
    reader = csv.reader(
        io.StringIO(content, newline=""), delimiter=delimiter, strict=True
    )
    fields = [v.strip().casefold() for v in next(reader, [])]
    if {"gak", "seneste kurs", "værdi dkk"} <= set(fields):
        return "Nordnet", holdings_csv(
            reader, fields, filename, depot_number, snapshot_date
        )
    if "transaktionstype" in fields and (
        "depot" in fields or "bogføringsdag" in fields
    ):
        return "Nordnet", nordnet_csv(reader, fields)
    if delimiter != ";":
        raise ValueError(
            "Vælg en semikolonsepareret bankfil eller en CSV-fil fra Nordnet."
        )
    return "CSV", bank_csv(reader, fields)


def bank_csv(reader, fields):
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
        if cents < 0:
            rows.append(bank_credit(day, item["tekst"], -cents))
        elif cents:
            rows.append(bank_purchase(day, item["tekst"], cents))
        else:
            skipped += 1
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
        CREATE TABLE IF NOT EXISTS investment_aliases(
          depot TEXT PRIMARY KEY, alias TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS savings_sources(
          key TEXT PRIMARY KEY, kind TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS savings_entries(
          expense INTEGER PRIMARY KEY REFERENCES expenses(id) ON DELETE CASCADE,
          kind TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS savings_rules(
          pattern TEXT PRIMARY KEY, merchant TEXT NOT NULL, kind TEXT NOT NULL);
        CREATE TRIGGER IF NOT EXISTS clear_savings_on_inclusion
          AFTER UPDATE OF excluded ON expenses WHEN NEW.excluded='' AND OLD.excluded!=''
          BEGIN DELETE FROM savings_entries WHERE expense=NEW.id; END;
        CREATE TABLE IF NOT EXISTS investments(
          id INTEGER PRIMARY KEY AUTOINCREMENT, batch INTEGER NOT NULL REFERENCES imports(id) ON DELETE CASCADE,
          fingerprint TEXT UNIQUE NOT NULL, depot TEXT NOT NULL, account TEXT NOT NULL,
          day TEXT NOT NULL, kind TEXT NOT NULL, instrument TEXT NOT NULL, currency TEXT NOT NULL, cents INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS investment_details(
          fingerprint TEXT PRIMARY KEY REFERENCES investments(fingerprint) ON DELETE CASCADE,
          details TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS investment_dates ON investments(depot,kind,day);
        CREATE INDEX IF NOT EXISTS by_day ON expenses(day);
        CREATE TABLE IF NOT EXISTS bank_refs(
          ref TEXT PRIMARY KEY, fingerprint TEXT UNIQUE NOT NULL
          REFERENCES expenses(fingerprint) ON DELETE CASCADE);
        CREATE TABLE IF NOT EXISTS transfer_receipts(
          batch INTEGER NOT NULL REFERENCES imports(id) ON DELETE CASCADE,
          match_key TEXT NOT NULL, occurrence INTEGER NOT NULL, ref TEXT UNIQUE,
          PRIMARY KEY(match_key, occurrence));
        CREATE TABLE IF NOT EXISTS transfer_conflicts(
          batch INTEGER NOT NULL REFERENCES imports(id) ON DELETE CASCADE,
          match_key TEXT PRIMARY KEY NOT NULL);
        CREATE TABLE IF NOT EXISTS transfer_payments(
          fingerprint TEXT PRIMARY KEY REFERENCES expenses(fingerprint) ON DELETE CASCADE,
          match_key TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS by_transfer ON transfer_payments(match_key);
        CREATE VIEW IF NOT EXISTS internal_transfers AS
          SELECT p.fingerprint FROM transfer_payments p
          JOIN transfer_receipts r USING(match_key)
          WHERE p.match_key NOT IN (SELECT match_key FROM transfer_conflicts)
          GROUP BY p.match_key HAVING count(*)=1;
        CREATE VIEW IF NOT EXISTS visible_expenses AS
          SELECT * FROM expenses WHERE fingerprint NOT IN (SELECT fingerprint FROM internal_transfers);
        """)
        initialize(db)
        if db.execute("PRAGMA user_version").fetchone()[0] < 4:
            with db:
                db.execute("BEGIN IMMEDIATE")
                # Old imports kept debits but discarded credits. Index the debits
                # now so reimporting just the receiving statement is sufficient.
                existing = db.execute("""
                    SELECT fingerprint, account, day, cents, merchant
                    FROM expenses JOIN imports ON imports.id=expenses.batch
                    WHERE source IN ('CSV','Danske Bank') AND cents>0""")
                db.executemany(
                    "INSERT OR IGNORE INTO transfer_payments VALUES(?,?)",
                    (
                        (r["fingerprint"], key)
                        for r in existing
                        if (key := transfer_key(r["account"], dict(r)))
                    ),
                )
                db.execute("PRAGMA user_version=4")
        db.execute("""CREATE TABLE IF NOT EXISTS category_styles(
          category TEXT PRIMARY KEY REFERENCES categories(key) ON UPDATE CASCADE ON DELETE CASCADE,
          icon TEXT NOT NULL, color TEXT NOT NULL)""")
        db.execute("""CREATE TABLE IF NOT EXISTS category_goals(
          category TEXT PRIMARY KEY REFERENCES categories(key) ON UPDATE CASCADE ON DELETE CASCADE,
          cents INTEGER NOT NULL CHECK(cents >= 0))""")
        with db:
            yield db
    finally:
        db.close()


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


def parse_statement(
    data, account="", *, filename="", depot_number="", snapshot_date=""
):
    try:
        if data.startswith(b"%PDF-"):
            source = account = "Bank Norwegian"
            parsed = norwegian(data)
        else:
            source, parsed = read_csv(data, filename, depot_number, snapshot_date)
            if source == "Nordnet":
                account = "Nordnet"
            else:
                account = " ".join(account.split()) or "Budget"
                if len(account) > 60:
                    raise ValueError("Kontonavnet er for langt.")
        rows, skipped, start, end = parsed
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


def ingest(data, account="", save=False, *, filename=""):
    return ingest_statements([parse_statement(data, account, filename=filename)], save)[
        0
    ]


def update_investment_aliases(db, changes):
    # The hashed depot is permanent. A display name never participates in matching.
    depots = {r[0] for r in db.execute("SELECT DISTINCT depot FROM investments")}
    if not changes.keys() <= depots:
        raise ValueError("Depotlisten er ændret. Genindlæs siden.")
    aliases = dict(db.execute("SELECT depot, alias FROM investment_aliases"))
    for depot, value in changes.items():
        name = " ".join(value.split())
        if len(name) > 60:
            raise ValueError("Brug højst 60 tegn pr. depotnavn.")
        aliases[depot] = name
    names = [name.casefold() for name in aliases.values() if name]
    if len(set(names)) != len(names):
        raise ValueError("Giv hvert depot sit eget navn.")
    for depot in changes:
        if aliases[depot]:
            db.execute(
                "INSERT INTO investment_aliases VALUES (?,?) "
                "ON CONFLICT(depot) DO UPDATE SET alias=excluded.alias",
                (depot, aliases[depot]),
            )
        else:
            db.execute("DELETE FROM investment_aliases WHERE depot=?", (depot,))


def ingest_statements(statements, save=False, *, investment_aliases=None):
    # Stage all accounts together so a preview sees both sides, in either order.
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        rules = get_rules(db)
        savings_rules = dict(db.execute("SELECT pattern,kind FROM savings_rules"))
        results = [
            _apply_statement(db, statement, save, rules, savings_rules)
            for statement in statements
        ]
        hidden = {
            r[0] for r in db.execute("SELECT fingerprint FROM internal_transfers")
        }
        for result in results:
            if result["source"] == "Nordnet":
                continue
            staged = result.pop("staged")
            new = [r for r in staged if r["fp"] not in hidden]
            result["skipped"] += len(staged) - len(new)
            result.update(
                added=len(new),
                excluded=sum(bool(r["excluded"]) for r in new),
                refunds=sum(r["cents"] < 0 for r in new),
                total=sum(r["cents"] for r in new if not r["excluded"]),
                rows=[]
                if save
                else [
                    {
                        k: r[k]
                        for k in ("day", "merchant", "cents", "category", "excluded")
                    }
                    for r in new
                ],
            )
        if save and investment_aliases:
            depots = {
                row["depot"]
                for statement in statements
                if statement[0] == "Nordnet"
                for row in statement[3]
            }
            if not investment_aliases.keys() <= depots:
                raise ValueError("Vælg kun depoter fra filen.")
            update_investment_aliases(db, investment_aliases)
        if not save:
            db.rollback()
        return results


def new_receipts(db, account, credits, conflicts):
    # Retain only a hash of the directed transfer. Unrelated income is discarded.
    seen = Counter()
    refs = set()
    for row in credits:
        key = transfer_key(account, row)
        ref = row.get("bank_ref")
        if ref and ref in refs:
            continue
        if "peer" in row:
            # Withdraw a text-only match if the bank identifies a different sender.
            description = row.copy()
            del description["peer"]
            text_key = transfer_key(account, description)
            if (
                text_key
                and text_key != key
                and not db.execute(
                    "SELECT 1 FROM transfer_conflicts WHERE match_key=?", (text_key,)
                ).fetchone()
            ):
                conflicts.add(text_key)
            if ref:
                db.execute(
                    "DELETE FROM transfer_receipts WHERE ref=? AND match_key IS NOT ?",
                    (ref, key),
                )
        if not key:
            continue
        if ref:
            refs.add(ref)
            if db.execute(
                "SELECT 1 FROM transfer_receipts WHERE ref=?", (ref,)
            ).fetchone():
                continue
        while True:
            seen[key] += 1
            slot = (key, seen[key])
            existing = db.execute(
                "SELECT ref FROM transfer_receipts WHERE match_key=? AND occurrence=?",
                slot,
            ).fetchone()
            if not existing:
                yield (*slot, ref)
                break
            if not ref:
                break
            if not existing["ref"]:
                db.execute(
                    "UPDATE transfer_receipts SET ref=? WHERE match_key=? AND occurrence=?",
                    (ref, *slot),
                )
                break


FILE_SOURCES = {"Danske Bank": "CSV", "Bank Norwegian · API": "Bank Norwegian"}
API_SOURCES = {file: api for api, file in FILE_SOURCES.items()}


def _same_description(family, api, file):
    if api == file:
        return True
    if family == "CSV":
        transfer = re.fullmatch(r"transf\. t (••••\d{4})", api)
        return bool(transfer and file == "overført til: " + transfer[1])

    # The card feed appends an ISO country code. The invoice separates
    # merchant and city with a comma, sometimes without a following space.
    merchant, sep, country = api.rpartition(" ")
    if not sep or not re.fullmatch("[a-z]{2}", country):
        return False
    if re.sub(r"[,\s]+", "", merchant) == re.sub(r"[,\s]+", "", file):
        return True
    # Some invoices print just a long terminal name without the two
    # location words. Require a whole prefix and an unambiguous counterpart.
    return (
        len(file) >= 16
        and "," not in file
        and merchant.startswith(file + " ")
        and bool(re.fullmatch(r"[^\W\d_]+ [^\W\d_]+", merchant[len(file) + 1 :]))
    )


def counterpart(db, source, account, row, used):
    """Find a one-to-one match only across the bank and its own file format."""
    incoming_api = source in FILE_SOURCES
    other = FILE_SOURCES.get(source) or API_SOURCES.get(source)
    if not other:
        return None
    matches = {}
    for candidate in db.execute(
        """SELECT e.fingerprint, e.merchant, i.account, b.ref
           FROM expenses e JOIN imports i ON i.id=e.batch
           LEFT JOIN bank_refs b ON b.fingerprint=e.fingerprint
           WHERE e.day=? AND e.cents=? AND i.source=? ORDER BY e.id""",
        (row["day"], row["cents"], other),
    ):
        fp = candidate["fingerprint"]
        if fp in used or candidate["account"].casefold() != account.casefold():
            continue
        if row.get("bank_ref") and candidate["ref"]:
            continue
        a, b = row["merchant"].casefold(), candidate["merchant"].casefold()
        comparison = (other, a, b) if incoming_api else (source, b, a)
        if _same_description(*comparison):
            matches.setdefault(b, fp)
    # Repeated, identical purchases consume one slot each. Different
    # plausible descriptions are ambiguous, so keep the incoming expense.
    return next(iter(matches.values())) if len(matches) == 1 else None


def _apply_statement(db, statement, save, rules, savings_rules):
    source, account, file_hash, rows, skipped, start, end = statement
    if source == "Nordnet":
        return _apply_nordnet(db, statement, save)
    credits = [r for r in rows if "credit" in r]
    rows = [r for r in rows if "credit" not in r]
    skipped += len(credits)
    conflicts = set()
    receipts = list(new_receipts(db, account, credits, conflicts))
    payments = {}
    savings = []
    seen = Counter()
    new = []
    links = {}
    known = db.execute("SELECT id FROM imports WHERE digest=?", (file_hash,)).fetchone()
    # Match either sync against its original file format, in either order.
    family = FILE_SOURCES.get(source, source)
    used = set()
    for r in rows:
        merchant = r["merchant"].casefold()
        key = (family, account.casefold(), r["day"], merchant, r["cents"])
        ref = r.get("bank_ref")
        transfer = transfer_key(account, r) if family == "CSV" else None
        if ref:
            previous = db.execute(
                """SELECT fingerprint, day, cents, account FROM bank_refs
                   JOIN expenses USING(fingerprint) JOIN imports ON imports.id=expenses.batch
                   WHERE ref=?""",
                (ref,),
            ).fetchone()
            if previous or ref in links:
                if previous and "peer" in r:
                    unchanged = (
                        previous["day"] == r["day"]
                        and previous["cents"] == r["cents"]
                        and previous["account"].casefold() == account.casefold()
                    )
                    payments[previous["fingerprint"]] = transfer if unchanged else None
                continue
        seen[key] += 1
        fp = digest(str((key, seen[key])))
        while fp in used or (
            ref
            and db.execute(
                "SELECT 1 FROM bank_refs WHERE fingerprint=?", (fp,)
            ).fetchone()
        ):
            seen[key] += 1
            fp = digest(str((key, seen[key])))
        exists = (
            known
            or db.execute(
                "SELECT 1 FROM expenses WHERE fingerprint=?", (fp,)
            ).fetchone()
        )
        if not exists:
            match = counterpart(db, source, account, r, used)
            if match:
                fp = match
                exists = True
                # This occurrence belongs to the other description's sequence.
                seen[key] -= 1
        used.add(fp)
        # Only bank identifiers can revise an existing match. Overlapping
        # statements with the same description must not override them.
        if (not exists and transfer) or (exists and "peer" in r):
            payments[fp] = transfer
        if ref:
            links[ref] = fp
        if not exists:
            if rule := matching_rule(merchant, rules):
                if rule["exclude"]:
                    r["excluded"] = r["excluded"] or "Rule"
                else:
                    r["category"] = rule["category"]
            if merchant in savings_rules and savings_eligible(r, source):
                r["excluded"] = r["excluded"] or "Rule"
                savings.append((savings_rules[merchant], fp))
            new.append(dict(r, fp=fp))
    dup = len(rows) - len(new)
    if new or receipts or conflicts:
        batch = (
            known["id"]
            if known
            else db.execute(
                "INSERT INTO imports(digest,source,account,start,end,skipped,duplicates) VALUES(?,?,?,?,?,?,?)",
                (file_hash, source, account, start, end, skipped, dup),
            ).lastrowid
        )
        db.executemany(
            "INSERT INTO expenses(batch,fingerprint,day,merchant,cents,category,excluded) VALUES(:batch,:fp,:day,:merchant,:cents,:category,:excluded)",
            [dict(r, batch=batch) for r in new],
        )
        db.executemany(
            """INSERT INTO savings_entries(expense,kind)
               SELECT id,? FROM expenses WHERE fingerprint=?""",
            savings,
        )
        db.executemany(
            "INSERT INTO transfer_conflicts(batch,match_key) VALUES(?,?)",
            [(batch, key) for key in conflicts],
        )
        db.executemany(
            "INSERT INTO transfer_receipts(batch,match_key,occurrence,ref) VALUES(?,?,?,?)",
            [(batch, *receipt) for receipt in receipts],
        )
    db.executemany(
        "DELETE FROM transfer_payments WHERE fingerprint=?",
        [(fp,) for fp, key in payments.items() if not key],
    )
    db.executemany(
        """INSERT INTO transfer_payments(fingerprint,match_key) VALUES(?,?)
           ON CONFLICT(fingerprint) DO UPDATE SET match_key=excluded.match_key""",
        [(fp, key) for fp, key in payments.items() if key],
    )
    if links:
        db.executemany(
            "INSERT INTO bank_refs(ref,fingerprint) VALUES(?,?)", links.items()
        )
    return {
        "account": account,
        "source": source,
        "start": start,
        "end": end,
        "skipped": skipped,
        "duplicates": dup,
        "staged": new,
        "can_save": bool(new or receipts),
    }


def _apply_nordnet(db, statement, save):
    pending = set()
    source, account, file_hash, rows, skipped, start, end = statement
    snapshot = rows[0]["kind"] == "holding"
    if snapshot:
        # A snapshot describes the entire set of positions for a depot on a date.
        # Never merge a partial or changed file with an existing snapshot.
        existing = {
            r[0]
            for r in db.execute(
                "SELECT fingerprint FROM investments WHERE depot=? AND day=? AND kind='holding'",
                (rows[0]["depot"], start),
            )
        }
        if existing and existing != {r["fp"] for r in rows}:
            raise ValueError(
                "Der findes allerede en anden beholdning for dette depot på datoen. Fjern den tidligere fil under Filer, hvis den skal erstattes."
            )
    new = []
    enrich = []
    for row in rows:
        fp = row["fp"]
        if fp in pending:
            continue
        pending.add(fp)
        stored = db.execute(
            """SELECT day,currency,cents,details FROM investments
               LEFT JOIN investment_details USING(fingerprint) WHERE fingerprint=?""",
            (fp,),
        ).fetchone()
        if not stored:
            new.append(row)
        elif stored["details"] is None and all(
            stored[k] == row[k] for k in ("day", "currency", "cents")
        ):
            # Imports from before the holdings feature lack transaction details.
            enrich.append(row)

    duplicates = len(rows) - len(new)
    if new:
        # A previous import may have covered part of this file and later
        # been deleted. Identify this batch by the rows actually inserted.
        batch_hash = digest(file_hash + "".join(r["fp"] for r in new))
        batch = db.execute(
            "INSERT INTO imports(digest,source,account,start,end,skipped,duplicates) VALUES(?,?,?,?,?,?,?)",
            (batch_hash, source, account, start, end, skipped, duplicates),
        ).lastrowid
        db.executemany(
            """INSERT INTO investments(batch,fingerprint,depot,account,day,kind,instrument,currency,cents)
            VALUES(:batch,:fp,:depot,:account,:day,:kind,:instrument,:currency,:cents)""",
            [dict(r, batch=batch) for r in new],
        )
    db.executemany(
        "INSERT INTO investment_details(fingerprint,details) VALUES(?,?)",
        [(r["fp"], json.dumps(r["details"], ensure_ascii=False)) for r in new + enrich],
    )
    return {
        "source": source,
        "snapshot": snapshot,
        "enriched": len(enrich),
        "can_save": bool(new or enrich),
        "account": account,
        "start": start,
        "end": end,
        "skipped": skipped,
        "duplicates": duplicates,
        "added": len(new),
        "excluded": 0,
        "refunds": 0,
        "total": 0,
        "rows": []
        if save
        else [{k: v for k, v in r.items() if k != "fp"} for r in new],
    }


def savings_eligible(row, source=None):
    return (
        (source or row["source"]) in ("CSV", "Danske Bank")
        and row["cents"] > 0
        and row["excluded"] != "Card repayment"
        and not REPAY.search(row["merchant"])
    )


def remember_savings(db, merchant, kind):
    """Apply the choice now and on new imports, leaving later exceptions intact."""
    pattern = merchant.casefold()
    db.execute(
        """INSERT INTO savings_rules VALUES(?,?,?)
           ON CONFLICT(pattern) DO UPDATE SET kind=excluded.kind""",
        (pattern, merchant, kind),
    )
    db.create_function("fold", 1, str.casefold)
    ids = [
        row["id"]
        for row in db.execute(
            """SELECT e.id,e.merchant,e.excluded,e.cents,i.source FROM visible_expenses e
               JOIN imports i ON i.id=e.batch WHERE fold(e.merchant)=?""",
            (pattern,),
        )
        if savings_eligible(row)
    ]
    db.executemany(
        "UPDATE expenses SET excluded='Rule' WHERE id=? AND excluded=''",
        [(i,) for i in ids],
    )
    db.executemany(
        """INSERT INTO savings_entries VALUES(?,?)
           ON CONFLICT(expense) DO UPDATE SET kind=excluded.kind""",
        [(i, kind) for i in ids],
    )


def savings_sources(db, rows=None):
    """Offer only confirmed account pairs and otherwise excluded bank debits."""
    saved = dict(db.execute("SELECT key,kind FROM savings_sources"))
    overrides = dict(db.execute("SELECT expense,kind FROM savings_entries"))
    rules = {
        r["pattern"]: {"merchant": r["merchant"], "kind": r["kind"]}
        for r in db.execute("SELECT * FROM savings_rules ORDER BY pattern")
    }
    accounts, groups, transfers = {}, {}, []

    def account_key(name):
        key = digest("account:" + name.casefold())
        accounts.setdefault(key, {"name": name, "selected": key in saved})
        return key

    # Derive the recipient from the matching statement, never the incoming text.
    for row in db.execute("""
        SELECT e.day,e.cents,i.account AS sender,j.account AS recipient
        FROM internal_transfers t JOIN expenses e USING(fingerprint)
        JOIN imports i ON i.id=e.batch
        JOIN transfer_payments p ON p.fingerprint=t.fingerprint
        JOIN transfer_receipts r ON r.match_key=p.match_key
        JOIN imports j ON j.id=r.batch
        """):
        transfers.append(
            {
                "day": row["day"],
                "cents": row["cents"],
                "sender": account_key(row["sender"]),
                "recipient": account_key(row["recipient"]),
            }
        )
    if rows is None:
        rows = db.execute("""
            SELECT e.*,i.account,i.source FROM visible_expenses e
            JOIN imports i ON i.id=e.batch WHERE e.excluded!=''
            """)
    for row in rows:
        if not savings_eligible(row):
            continue
        account, merchant = row["account"], row["merchant"]
        key = digest("transfer:" + str((account.casefold(), merchant.casefold())))
        default = saved.get(key, "")
        override = overrides.get(row["id"])
        if isinstance(row, dict):
            row["savings"] = {"default": default, "override": override}
            if rule := rules.get(merchant.casefold()):
                row["savings"]["rule"] = rule["kind"]
        if not row["excluded"]:
            continue
        if key not in groups:
            groups[key] = {
                "account": account,
                "sender": digest("account:" + account.casefold()),
                "merchant": merchant,
                "kind": default,
                "rows": [],
            }
        item = {"day": row["day"], "cents": row["cents"]}
        if override is not None:
            item["kind"] = override
        groups[key]["rows"].append(item)
    return {
        "accounts": accounts,
        "transfers": transfers,
        "groups": groups,
        "rules": list(rules.values()),
    }


def ledger(*, include_savings=False):
    with database() as db:
        db.execute("BEGIN")
        catalog = labels(db)
        styles = category_styles(db)
        goals = category_goals(db)
        rules = get_rules(db)
        imports = [
            dict(r)
            for r in db.execute("""SELECT i.id,source,account,start,end,skipped,duplicates,added,
          count(e.id) AS n, sum(CASE WHEN excluded='' THEN cents ELSE 0 END) AS total,
          coalesce(sum(excluded!=''),0) AS excluded FROM imports i LEFT JOIN visible_expenses e ON e.batch=i.id
          WHERE i.source!='Nordnet' GROUP BY i.id ORDER BY i.id DESC""")
        ]
        investment_aliases = dict(
            db.execute("SELECT depot, alias FROM investment_aliases")
        )
        investment_imports = [
            dict(r)
            for r in db.execute("""
            SELECT i.id, i.source, i.account, i.start, i.end, i.skipped, i.duplicates, i.added,
                   count(*) AS n, count(DISTINCT v.depot) AS depots, min(v.account) AS label, min(v.depot) AS depot, max(v.kind='holding') AS snapshot
            FROM imports i JOIN investments v ON v.batch=i.id GROUP BY i.id ORDER BY i.id DESC""")
        ]
        investments = [
            {**dict(r), "details": json.loads(r["details"] or "{}")}
            for r in db.execute("""
            SELECT id,batch,depot,account,day,kind,instrument,currency,cents,details
            FROM investments LEFT JOIN investment_details USING(fingerprint)
            ORDER BY day DESC,id DESC""")
        ]
        rows = [
            dict(r)
            for r in db.execute(
                """SELECT e.*,account,source FROM visible_expenses e JOIN imports i ON i.id=e.batch ORDER BY day DESC,e.id DESC"""
            )
        ]
        savings = savings_sources(db, rows) if include_savings else None
    for r in rows:
        del r["fingerprint"]
    return {
        **({"savings": savings} if include_savings else {}),
        "imports": imports,
        "investment_imports": investment_imports,
        "investment_aliases": investment_aliases,
        "investments": investments,
        "rows": rows,
        "categories": list(catalog),
        "labels": catalog,
        "styles": styles,
        "goals": goals,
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


def period_report(
    start,
    end,
    previous_start,
    book=None,
    *,
    previous_end=None,
    baseline=None,
    category_filter=None,
):
    """Compare two inclusive ranges, defaulting to an adjacent prior period."""
    for day in (start, end, previous_start):
        if date.fromisoformat(day).isoformat() != day:
            raise ValueError("Ugyldig dato.")
    if not previous_start < start <= end:
        raise ValueError("Ugyldig periode.")
    if previous_end is None:
        previous_end = date.fromordinal(
            date.fromisoformat(start).toordinal() - 1
        ).isoformat()
    if (
        date.fromisoformat(previous_end).isoformat() != previous_end
        or not previous_start <= previous_end < end
    ):
        raise ValueError("Ugyldig sammenligningsperiode.")
    book = book or ledger()
    selected = set(category_filter or ())
    if not selected.issubset(book["labels"]):
        raise ValueError("Ukendt kategori.")
    totals = defaultdict(Counter)
    current = Counter()
    prior = Counter()
    count = 0
    has_current = has_prior = False
    for r in book["rows"]:
        if r["excluded"]:
            continue
        day, category, cents = r["day"], r["category"], r["cents"]
        # A category with no purchases in an active period contributes zero.
        included = not selected or category in selected
        if day[:4] == end[:4]:
            month = totals[day[:7]]
            if included:
                month[category] += cents
        if start <= day <= end:
            has_current = True
            if included:
                current[category] += cents
                count += 1
        if previous_start <= day <= previous_end:
            has_prior = True
            if included:
                prior[category] += cents
    year = sorted(totals)

    def stats(cat=None):
        def net(values):
            return values[cat] if cat else sum(values.values())

        values = [net(totals[m]) for m in year]
        return {
            "total": net(current),
            "last": net(prior) if has_prior else None,
            "average": round(sum(values) / len(values)) if values else None,
            "median": round(median(values)) if values else None,
        }

    cats = set(current).union(prior, *totals.values())
    history = {}
    if selected:
        history.update(category_filter=sorted(selected), has_activity=has_current)
    if baseline:
        estimate = historical_baseline(
            book, start, end, baseline, FILE_SOURCES, selected
        )
        cats.update(estimate.get("categories", {}))
        history["baseline"] = estimate
    return dict(
        **history,
        start=start,
        end=end,
        previous_start=previous_start,
        previous_end=previous_end,
        months=year,
        category_labels=book["labels"],
        monthly_totals={m: sum(totals[m].values()) for m in year},
        count=count,
        **stats(),
        categories={k: stats(k) for k in sorted(cats, key=lambda c: (-current[c], c))},
        coverage=[
            {k: b[k] for k in ("account", "start", "end", "source")}
            for b in book["imports"]
            if (b["start"] <= end and b["end"] >= start)
            or (b["start"] <= previous_end and b["end"] >= previous_start)
        ],
    )
