"""Independent server-side Enable Banking sessions for the household."""

import asyncio
import json
import logging
import os
import secrets
import sqlite3
import tempfile
import threading
import time
from contextlib import asynccontextmanager, contextmanager, suppress
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Literal, NamedTuple
from urllib.parse import urlsplit

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field

import enable_banking as provider
from enable_banking import BankError, ConsentExpired
from ledger import ingest_statements

router = APIRouter(prefix="/api/bank")
CALLBACK = "/api/bank/callback"
COOKIE = "fjord_bank"
# The standard deployment runs one Uvicorn worker. Never hold a SQLite
# transaction across a network request or race a sync against a disconnect.
Institution = Literal["danske", "norwegian"]
locks = {key: threading.Lock() for key in provider.BANKS}


class Attempt(NamedTuple):
    state: str
    browser: str
    deadline: float
    history_from: str | None


pending: dict[str, Attempt] = {}


def path(institution="danske"):
    filename = (
        "enable-banking.json"
        if institution == "danske"
        else "enable-banking-norwegian.json"
    )
    return Path(os.getenv("DATA_DIR", "data")) / filename


def read(institution="danske"):
    try:
        return json.loads(path(institution).read_text())
    except FileNotFoundError:
        return None


def write(data, institution="danske"):
    target = path(institution)
    target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=target.parent, mode="w", delete=False) as f:
        try:
            json.dump(data, f)
            f.close()
            os.replace(f.name, target)
        finally:
            Path(f.name).unlink(missing_ok=True)


def redirect_url():
    return os.getenv("ENABLE_BANKING_REDIRECT_URL", "").strip()


def configured():
    return bool(os.getenv("ENABLE_BANKING_APP_ID") and redirect_url())


def expired(data):
    return data.get("renew", False) or datetime.fromisoformat(
        data["expires"]
    ) <= datetime.now(UTC)


def setup_origin():
    # Only link to the configured site. Never use Host or return a callback
    # with credentials, query parameters or a fragment to the browser.
    address = redirect_url()
    try:
        url = urlsplit(address)
        if not url.hostname or url.username is not None or url.port == 0:
            return None
        if url.scheme != "https" and not (
            url.scheme == "http" and url.hostname in ("localhost", "127.0.0.1", "::1")
        ):
            return None
        origin = f"{url.scheme}://{url.netloc}"
        if "\\" in origin or any(c.isspace() for c in origin):
            return None
        return origin if address == origin + CALLBACK else None
    except ValueError:
        return None


def connections():
    origin = setup_origin() if configured() else None
    return {
        key: {"name": names[0], "setup_origin": origin, **status(key)}
        for key, names in provider.BANKS.items()
    }


def status(institution="danske"):
    if not configured():
        return {"configured": False}
    try:
        data = read(institution)
        if not data:
            return {"configured": True}
        return {
            "configured": True,
            "expires": data["expires"],
            "renew": expired(data),
            "last": data.get("last"),
            "history_from": data.get("history_from"),
            "error": data.get("error"),
            "accounts": [
                {
                    "id": ident,
                    "label": a["label"],
                    "name": a["name"],
                    "selected": a["selected"],
                    "locked": bool(a.get("through")),
                }
                for ident, a in data["accounts"].items()
            ],
        }
    except (OSError, KeyError, TypeError, ValueError, AttributeError):
        return {
            "configured": True,
            "error": "Bankforbindelsen kunne ikke læses på serveren.",
        }


@contextmanager
def operation(institution):
    lock = locks[institution]
    if not configured():
        raise HTTPException(503, "Enable Banking er ikke sat op på serveren.")
    if not lock.acquire(blocking=False):
        raise HTTPException(409, "Bankforbindelsen er optaget. Prøv igen om lidt.")
    try:
        yield
    except BankError as exc:
        raise HTTPException(502, str(exc)) from None
    except (ValueError, KeyError, TypeError, AttributeError, OSError, OverflowError):
        raise HTTPException(
            502, "Kontrollér bankforbindelsen og serverens opsætning."
        ) from None
    finally:
        lock.release()


def check_origin(req):
    origin = setup_origin()
    if not origin:
        raise BankError(
            "Kontrollér returadressen i serverens opsætning af Enable Banking."
        )
    if str(req.base_url).rstrip("/") != origin:
        raise BankError(f"Åbn {origin}/#bank-setup for at godkende bankforbindelsen.")


class ImportPeriod(BaseModel, extra="forbid"):
    history_from: date | None = None


@router.post("/connect")
def connect(
    req: Request,
    response: Response,
    institution: Institution = "danske",
    period: ImportPeriod | None = None,
):
    with operation(institution):
        check_origin(req)
        first = period.history_from if period else None
        if first and first > datetime.now(UTC).date() - timedelta(days=90):
            raise HTTPException(422, "Vælg en dato mindst 90 dage tilbage.")
        state = institution + "." + secrets.token_urlsafe(32)
        browser = secrets.token_urlsafe(32)
        url = provider.start(state, redirect_url(), institution, extended=bool(first))
        pending[institution] = Attempt(
            state, browser, time.monotonic() + 600, first.isoformat() if first else None
        )
        response.set_cookie(
            COOKIE + "_" + institution,
            browser,
            max_age=600,
            path=CALLBACK,
            httponly=True,
            secure=redirect_url().startswith("https:"),
            samesite="lax",
        )
        return {"url": url}


@router.get("/callback")
def callback(req: Request, state: str = "", code: str = "", error: str = ""):
    institution = state.partition(".")[0]
    if institution not in provider.BANKS:
        return RedirectResponse("/#bank-invalid", 303)
    fragment = "/#bank-" + ("norwegian-" if institution == "norwegian" else "")
    cookie = COOKIE + "_" + institution
    outcome = "error"
    try:
        with operation(institution):
            check_origin(req)
            attempt = pending.get(institution)
            if (
                not attempt
                or time.monotonic() >= attempt.deadline
                or not secrets.compare_digest(attempt.state.encode(), state.encode())
                or not secrets.compare_digest(
                    attempt.browser.encode(), req.cookies.get(cookie, "").encode()
                )
            ):
                return RedirectResponse(fragment + "invalid", 303)
            del pending[institution]
            if error or not code:
                outcome = "cancelled"
            else:
                previous = read(institution)
                data = provider.authorize(code, institution)
                if not data["accounts"]:
                    outcome = "empty"
                    provider.revoke(data["session"])
                else:
                    if previous:
                        for ident, account in data["accounts"].items():
                            old = previous["accounts"].get(ident)
                            if old:
                                for key in ("selected", "name", "through"):
                                    if key in old:
                                        account[key] = old[key]
                        data["last"] = previous.get("last")
                        if attempt.history_from and previous.get("next"):
                            data["next"] = previous["next"]
                    if attempt.history_from:
                        data["history_from"] = attempt.history_from
                    write(data, institution)
                    outcome = "connected"
                    if previous and previous["session"] != data["session"]:
                        with suppress(BankError):
                            provider.revoke(previous["session"])
    except HTTPException:
        pass
    response = RedirectResponse(fragment + outcome, 303)
    response.delete_cookie(cookie, path=CALLBACK)
    return response


class Selection(BaseModel, extra="forbid"):
    accounts: dict[str, str] = Field(max_length=100)


@router.put("/accounts")
def select_accounts(selection: Selection, institution: Institution = "danske"):
    with operation(institution):
        data = read(institution)
        if not data or not selection.accounts.keys() <= data["accounts"].keys():
            raise HTTPException(409, "Kontolisten er ændret. Genindlæs siden.")
        names = set()
        for ident, account in data["accounts"].items():
            account["selected"] = ident in selection.accounts
            if account["selected"]:
                name = " ".join(selection.accounts[ident].split())
                if (
                    not name
                    or len(name) > 60
                    or (account.get("through") and name != account["name"])
                ):
                    raise HTTPException(422, "Brug et fast kontonavn på højst 60 tegn.")
                account["name"] = name
            if account["name"]:
                key = account["name"].casefold()
                if key in names:
                    raise HTTPException(422, "Giv hver konto sit eget navn.")
                names.add(key)
        write(data, institution)
        return {"ok": True}


def transfer_peers(selected):
    peers = {}
    for _, account in selected:
        for key in account.get("account_keys", []):
            peers[key] = account["name"] if key not in peers else None
    return peers


def sync(institution="danske", *, automatic=False, history_from=None):
    with operation(institution):
        data = read(institution)
        if not data or expired(data):
            if automatic:
                return
            raise ConsentExpired()
        selected = [(k, v) for k, v in data["accounts"].items() if v["selected"]]
        if not selected:
            if automatic:
                return
            raise HTTPException(422, "Vælg først en konto.")
        now = datetime.now(UTC)
        if history_from and (
            automatic or data.get("history_from") != history_from.isoformat()
        ):
            raise HTTPException(409, "Godkend først den valgte startdato i banken.")
        if (
            automatic
            and data.get("next")
            and now < datetime.fromisoformat(data["next"])
        ):
            return
        try:
            peers = transfer_peers(selected)
            statements = [
                provider.statement(
                    k,
                    v,
                    now.date(),
                    institution,
                    history_from=history_from,
                    peers=peers,
                )
                for k, v in selected
            ]
            results = ingest_statements(statements, save=True)
        except (
            BankError,
            sqlite3.Error,
            ValueError,
            TypeError,
            KeyError,
            AttributeError,
            OverflowError,
        ) as exc:
            # A failed one-off history fetch must not delay regular updates.
            if history_from and not isinstance(exc, ConsentExpired):
                if isinstance(exc, BankError):
                    raise
                raise BankError(
                    "Kunne ikke hente historikken. Prøv en senere startdato eller forny adgangen."
                ) from None
            data["renew"] = isinstance(exc, ConsentExpired)
            data["error"] = (
                str(exc)
                if isinstance(exc, BankError)
                else "Kunne ikke hente alle posteringer. Prøv igen senere."
            )
            data["next"] = (now + timedelta(hours=6)).isoformat()
            write(data, institution)
            raise BankError(data["error"]) from None
        for _, account in selected:
            account["through"] = now.date().isoformat()
        if not automatic:
            data.pop("history_from", None)
        data.update(
            last=now.isoformat(), error=None, next=(now + timedelta(days=1)).isoformat()
        )
        write(data, institution)
        summary = {
            key: sum(r[key] for r in results)
            for key in ("added", "duplicates", "skipped")
        }
        if history_from:
            summary["oldest"] = {
                r["account"]: r["start"] if r["added"] or r["duplicates"] else None
                for r in results
            }
        return summary


@router.post("/sync")
def sync_now(institution: Institution = "danske", period: ImportPeriod | None = None):
    return sync(institution, history_from=period.history_from if period else None)


@router.delete("")
def disconnect(institution: Institution = "danske"):
    with operation(institution):
        pending.pop(institution, None)
        data = read(institution)
        if data:
            provider.revoke(data["session"])
            path(institution).unlink(missing_ok=True)
        return {"ok": True}


def sync_due():
    for institution in provider.BANKS:
        try:
            sync(institution, automatic=True)
        except HTTPException as exc:
            if exc.status_code != 409:
                logging.getLogger(__name__).warning(
                    "Fjord sync failed for %s. Check bank settings.", institution
                )


async def scheduler():
    while True:
        await asyncio.to_thread(sync_due)
        await asyncio.sleep(900)


@asynccontextmanager
async def daily_sync():
    task = asyncio.create_task(scheduler()) if configured() else None
    try:
        yield
    finally:
        if task:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task
