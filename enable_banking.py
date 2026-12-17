"""Read-only Enable Banking API client for Danish personal accounts."""

import os
import re
import time
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from uuid import UUID

import httpx
import jwt

from ledger import bank_credit, bank_purchase, digest, norwegian_merchant, purchase

BANKS = {
    "danske": ("Danske Bank", "Danske Bank Personal"),
    "norwegian": ("Bank Norwegian",),
}
# Production AIS logins can use either host. Keep the slash after the
# hostname so credentials, extra ports and lookalike domains cannot match.
LOGIN_PREFIXES = (
    "https://auth.enablebanking.com/ais/",
    "https://tilisy.enablebanking.com/ais/",
)
CARD_PAYMENT = re.compile(
    r"^(?:indbetaling|inbetaling|innbetaling|kortbetaling modtaget|betaling af faktura|"
    r"payment received|repayment|card repayment|credit card payment|giroindbetaling|"
    r"betalingsservice|overførsel fra)\b",
    re.IGNORECASE,
)


class BankError(Exception):
    """Only fixed, user-facing messages. Never include a response, URL or key."""


class ConsentExpired(BankError):
    def __init__(self):
        super().__init__(
            "Adgangen er udløbet eller tilbagekaldt. Forny bankforbindelsen."
        )


def key_file():
    return Path(
        os.getenv("ENABLE_BANKING_KEY_FILE", "/run/secrets/enable-banking/private.pem")
    )


def token():
    now = int(time.time())
    try:
        return jwt.encode(
            {
                "iss": "enablebanking.com",
                "aud": "api.enablebanking.com",
                "iat": now,
                "exp": now + 600,
            },
            key_file().read_bytes(),
            algorithm="RS256",
            headers={"kid": str(UUID(os.getenv("ENABLE_BANKING_APP_ID", "")))},
        )
    except (OSError, ValueError, TypeError, jwt.PyJWTError):
        raise BankError("Tjek app-id og den private RSA-nøgle på serveren.") from None


def request(method, path, **kwargs):
    try:
        response = httpx.request(
            method,
            "https://api.enablebanking.com" + path,
            headers={
                "Authorization": "Bearer " + token(),
                "Accept": "application/json",
            },
            timeout=30,
            follow_redirects=False,
            trust_env=False,
            **kwargs,
        )
        data = response.json()
        if response.is_success and isinstance(data, dict):
            return data
        error = data.get("error") if isinstance(data, dict) else None
        if (
            response.status_code == 403
            and isinstance(data, dict)
            and "not active" in str(data.get("message", "")).lower()
        ):
            raise BankError(
                "Aktivér appen i Enable Banking ved at tilknytte egne konti først."
            )
        if error in (
            "EXPIRED_SESSION",
            "CLOSED_SESSION",
            "REVOKED_SESSION",
            "SESSION_DOES_NOT_EXIST",
            "ASPSP_PSU_ACTION_REQUIRED",
        ):
            raise ConsentExpired()
        if response.status_code == 429 or error == "ASPSP_RATE_LIMIT_EXCEEDED":
            raise BankError(
                "Bankens grænse for opslag er nået. Prøv igen om seks timer."
            )
        if response.status_code == 401:
            raise BankError("Enable Banking afviste adgangen. Tjek app-id og nøgle.")
    except (httpx.HTTPError, ValueError):
        pass
    raise BankError(
        "Enable Banking kunne ikke gennemføre forespørgslen. Prøv igen senere."
    )


def start(state, redirect, institution="danske", *, extended=False):
    names = BANKS[institution]
    banks = request("GET", "/aspsps", params={"country": "DK"})["aspsps"]
    bank = next(
        (
            b
            for b in banks
            if b["name"] in names
            and b["country"] == "DK"
            and "personal" in b["psu_types"]
        ),
        None,
    )
    if not bank:
        raise BankError(f"{names[0]} er ikke tilgængelig for privatkonti i Danmark.")
    days = 90 if institution == "norwegian" else 180
    duration = min(bank["maximum_consent_validity"], days * 86400) - 60
    result = request(
        "POST",
        "/auth",
        json={
            "access": {
                "valid_until": (
                    datetime.now(UTC) + timedelta(seconds=duration)
                ).isoformat(),
                "transactions": True,
                "balances": False,
                "transactions_extended_history": extended,
            },
            "aspsp": {"name": bank["name"], "country": "DK"},
            "psu_type": "personal",
            "language": "da",
            "state": state,
            "redirect_url": redirect,
        },
    )
    url = result.get("url")
    if not isinstance(url, str) or not url.startswith(LOGIN_PREFIXES):
        raise BankError("Enable Banking returnerede en ukendt loginadresse.")
    return url


def account_label(item, ident):
    """Keep the bank's display name separate from the stable ledger alias."""
    number = item.get("account_id") or {}
    raw = number.get("iban") or (number.get("other") or {}).get("identification") or ""
    suffix = "".join(re.findall(r"\d", raw))[-4:]
    parts = []
    # Enable Banking uses "name" for the account holders, not the account.
    for field in ("details", "product"):
        name = " ".join((item.get(field) or "").split())
        # A bank may supply a formatted IBAN or card number as its name.
        if (
            name
            and name != item.get("name")
            and len(name) <= 80
            and not re.search(r"\d(?:[\s.-]*\d){3}", name)
        ):
            parts.append(name)
            break
    if item.get("cash_account_type") == "CARD":
        parts.append("Kort")
    parts += ["DKK", "•••• " + suffix if len(suffix) == 4 else "ID " + ident[:6]]
    return " · ".join(parts)


def account_key(number):
    """Match complete bank identifiers only. Display labels and suffixes are ambiguous."""
    if not number:
        return None
    iban = "".join((number.get("iban") or "").split()).upper()
    if re.fullmatch(r"[A-Z]{2}\d{2}[A-Z0-9]{11,30}", iban) and "XXXX" not in iban:
        return digest("iban:" + iban)
    local = "".join(((number.get("other") or {}).get("identification") or "").split())
    if re.fullmatch(r"\d{8,20}", local):
        return digest("local:" + local)
    return None


def account_keys(number):
    """Danske Bank reports IBAN, BBAN or the account without the four-digit registration."""
    keys = set()
    if primary := account_key(number):
        keys.add(primary)
    other = (number or {}).get("other") or {}
    domestic = "".join((other.get("identification") or "").split())
    if other.get("scheme_name") in ("BBAN", "BANK") and re.fullmatch(
        r"\d{14}", domestic
    ):
        keys.update((digest("local:" + domestic), digest("local:" + domestic[4:])))
    return sorted(keys)


def transfer_peer(item, row, peers):
    incoming = "credit" in row
    field = "debtor_account" if incoming else "creditor_account"
    if number := item.get(field):
        # Never shorten a supplied counterparty number or override it with free text.
        row["peer"] = peers.get(account_key(number))
        return
    title = " ".join(item.get("remittance_information") or []).strip()
    pattern = (
        r"transf\. f (\d{10}|\d{14})" if incoming else r"transf\. t (\d{10}|\d{14})"
    )
    if match := re.fullmatch(pattern, title, re.IGNORECASE):
        row["peer"] = peers.get(digest("local:" + match[1]))


def authorize(code, institution="danske"):
    names = BANKS[institution]
    result = request("POST", "/sessions", json={"code": code})
    if (
        result["aspsp"]["country"] != "DK"
        or result["aspsp"]["name"] not in names
        or result["psu_type"] != "personal"
        or not result["access"].get("transactions", True)
    ):
        raise BankError(f"Vælg en dansk privatkonto i {names[0]}.")
    expires = datetime.fromisoformat(result["access"]["valid_until"])
    if expires <= datetime.now(UTC):
        raise ConsentExpired()
    accounts = {}
    for item in result["accounts"]:
        if (
            item.get("currency") != "DKK"
            or (institution == "norwegian" and item.get("cash_account_type") == "SVGS")
            or not item.get("uid")
            or not item.get("identification_hash")
        ):
            continue
        # Preserve existing Danske Bank mappings across consent renewals.
        prefix = "norwegian:" if institution == "norwegian" else ""
        ident = digest(prefix + item["identification_hash"])
        accounts[ident] = {
            "uid": str(UUID(item["uid"])),
            "label": account_label(item, ident),
            "account_keys": account_keys(item.get("account_id"))
            if institution == "danske"
            else [],
            "name": "",
            "selected": False,
        }
    return {
        "session": str(UUID(result["session_id"])),
        "expires": expires.isoformat(),
        "accounts": accounts,
    }


def revoke(session):
    try:
        request("DELETE", "/sessions/" + str(UUID(session)))
    except ConsentExpired:
        pass


def expense(item, ident, institution="danske", *, include_credits=False):
    card = institution == "norwegian"
    credit = item.get("credit_debit_indicator") == "CRDT"
    if item["status"] != "BOOK" or (
        item["credit_debit_indicator"] != "DBIT"
        and not (credit and (card or include_credits))
    ):
        return None
    amount = item["transaction_amount"]
    if amount["currency"] != "DKK":
        return None
    raw = amount["amount"]
    if not re.fullmatch(r"\d{1,15}(?:\.\d{1,2})?", raw):
        raise BankError("Banken sendte et ukendt beløbsformat.")
    whole, _, fraction = raw.partition(".")
    cents = int(whole) * 100 + int(fraction.ljust(2, "0"))
    if not cents:
        return None
    booked = (
        item.get("booking_date") or item.get("value_date") or item["transaction_date"]
    )
    # Card invoices use the purchase date, even for later postings.
    day = date.fromisoformat((item.get("transaction_date") if card else None) or booked)
    title = (
        " ".join(item.get("remittance_information") or []).strip()
        or (item.get("debtor" if credit else "creditor") or {}).get("name")
        or item.get("note")
        or BANKS[institution][0]
    )
    if card:
        description = (item.get("bank_transaction_code") or {}).get("description") or ""
        if credit and any(CARD_PAYMENT.match(s.strip()) for s in (title, description)):
            return None
        # A transfer to the card may have only the payer's name or a reference.
        # Preserve these for review without reducing spending by a repayment.
        transfer = item.get("debtor_account") or item.get("reference_number")
        ambiguous = title == "Bank Norwegian" or (
            transfer and not item.get("merchant_category_code")
        )
        excluded = "Transfer" if credit and ambiguous else ""
        row = purchase(
            day.isoformat(),
            norwegian_merchant(title),
            -cents if credit else cents,
            excluded,
        )
    elif credit:
        row = bank_credit(day.isoformat(), title, cents)
    else:
        row = bank_purchase(day.isoformat(), title, cents)
    if ref := item.get("entry_reference"):
        row["bank_ref"] = digest(ident + ":" + ref)
    return row


def statement(
    ident, account, today, institution="danske", *, history_from=None, peers=None
):
    # Re-read complete days to catch late bookings and preserve identical purchases.
    first = history_from or today - timedelta(days=89)
    if history_from is None and account.get("through"):
        first = max(first, date.fromisoformat(account["through"]) - timedelta(days=6))
    params = {
        "date_from": first.isoformat(),
        "transaction_status": "BOOK",
    }
    if history_from:
        # Enable Banking treats date_from as a hint with this strategy.
        # Enforce the requested booking dates locally on every page.
        params["strategy"] = "longest"
    else:
        params["date_to"] = today.isoformat()
    rows, skipped, pages = [], 0, set()
    while True:
        page = request(
            "GET", f"/accounts/{UUID(account['uid'])}/transactions", params=params
        )
        for item in page["transactions"]:
            row = expense(item, ident, institution, include_credits=True)
            # A recently booked purchase may predate the overlap window.
            booked = item.get("booking_date") or (row and row["day"])
            if row and first.isoformat() <= booked <= today.isoformat():
                if institution == "danske":
                    transfer_peer(item, row, peers or {})
                rows.append(row)
            else:
                skipped += 1
        key = page.get("continuation_key")
        if not key:
            break
        if key in pages or len(pages) >= 1000:
            raise BankError(
                "Banken returnerede en ufuldstændig liste. Prøv igen senere."
            )
        pages.add(key)
        params = {**params, "continuation_key": key}
    # Do not claim years of coverage when only recent expenses were available.
    oldest = min(
        (r["day"] for r in rows if "credit" not in r), default=today.isoformat()
    )
    return (
        "Bank Norwegian · API" if institution == "norwegian" else "Danske Bank",
        account["name"],
        digest(str((ident, time.time_ns()))),
        rows,
        skipped,
        oldest if history_from else min(first.isoformat(), oldest),
        today.isoformat(),
    )
