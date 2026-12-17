"""Simulated Danish personal accounts. No credentials or live bank requests."""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

import bank
import enable_banking as provider
import ledger
from app import app

CARD = "Bank Norwegian"
TODAY = datetime.now(UTC).date()
DAY = (TODAY - timedelta(days=2)).isoformat()


def transaction(title, ref, direction="DBIT", **changes):
    return {
        "entry_reference": ref,
        "remittance_information": [title],
        "status": "BOOK",
        "transaction_date": DAY,
        "booking_date": TODAY.isoformat(),
        "transaction_amount": {"amount": "16.45", "currency": "DKK"},
        "credit_debit_indicator": direction,
        **changes,
    }


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.setenv("ENABLE_BANKING_APP_ID", str(uuid4()))
    monkeypatch.setenv(
        "ENABLE_BANKING_REDIRECT_URL", "http://localhost/api/bank/callback"
    )
    monkeypatch.setattr(bank, "pending", {})
    # Exercise automatic sync explicitly, without launching a background worker.
    return TestClient(app, base_url="http://localhost", follow_redirects=False)


def test_separate_connections(client, monkeypatch):
    auth, revoked, fetched = {}, [], []
    uids = {name: str(uuid4()) for name in (CARD, "Danske Bank")}

    def request(method, path, **kwargs):
        if path == "/aspsps":
            return {
                "aspsps": [
                    {
                        "country": "DK",
                        "name": name,
                        "psu_types": ["personal"],
                        "maximum_consent_validity": 180 * 86400,
                    }
                    for name in uids
                ]
            }
        if path == "/auth":
            payload = kwargs["json"]
            auth[payload["aspsp"]["name"]] = payload
            return {"url": "https://auth.enablebanking.com/ais/start"}
        if path == "/sessions":
            name = kwargs["json"]["code"]
            account = {
                "currency": "DKK",
                "uid": uids[name],
                "identification_hash": "shared-hash",
                "cash_account_type": "CARD" if name == CARD else "CACC",
            }
            return {
                "session_id": str(uuid4()),
                "aspsp": {"name": name, "country": "DK"},
                "psu_type": "personal",
                "access": auth[name]["access"],
                "accounts": [
                    account,
                    dict(
                        account, cash_account_type="SVGS", identification_hash="savings"
                    ),
                ]
                if name == CARD
                else [account],
            }
        if method == "DELETE":
            revoked.append(path)
            return {}
        fetched.append(path)
        return {"transactions": [transaction("Shop", "same-ref")]}

    monkeypatch.setattr(provider, "request", request)

    def connect(key):
        return client.post("/api/bank/connect", params={"institution": key})

    def callback(name, code=None):
        response = client.get(
            bank.CALLBACK, params={"state": auth[name]["state"], "code": code or name}
        )
        return response.headers["location"]

    assert connect("unknown").status_code == 422
    assert connect("norwegian").is_success and connect("danske").is_success
    assert auth[CARD]["access"]["transactions"] and not auth[CARD]["access"]["balances"]
    assert datetime.fromisoformat(auth[CARD]["access"]["valid_until"]) < datetime.now(
        UTC
    ) + timedelta(days=90)
    assert callback("Danske Bank") == "/#bank-connected"
    assert callback(CARD) == "/#bank-norwegian-connected"
    assert callback(CARD).endswith("invalid")
    public = client.get("/api/book").json()["banks"]
    assert "shared-hash" not in str(public) and uids[CARD] not in str(public)
    assert len(public["norwegian"]["accounts"]) == 1
    for key, name in (("danske", "Budget"), ("norwegian", CARD)):
        ident = public[key]["accounts"][0]["id"]
        assert client.put(
            "/api/bank/accounts",
            params={"institution": key},
            json={"accounts": {ident: name}},
        ).is_success
        assert bank.sync(key, automatic=True)["added"] == 1
        assert bank.sync(key, automatic=True) is None
    assert len(fetched) == 2
    assert len(ledger.ledger()["rows"]) == 2
    saved = bank.read()
    card = bank.read("norwegian")
    connect("norwegian")
    assert callback(CARD, "Danske Bank").endswith("error")
    assert bank.read("norwegian") == card and bank.read() == saved
    connect("norwegian")
    assert callback(CARD).endswith("connected")
    assert bank.read("norwegian")["accounts"] == card["accounts"]
    assert revoked == ["/sessions/" + card["session"]]
    assert client.post("/api/bank/sync?institution=norwegian").json()["duplicates"] == 1
    assert client.delete("/api/bank?institution=norwegian").is_success
    assert not bank.read("norwegian") and bank.read() == saved
    assert len(ledger.ledger()["rows"]) == 2


@pytest.mark.parametrize("pdf_first", [False, True])
def test_invoice_overlap(client, monkeypatch, pdf_first):
    rows = [
        transaction("Netto 123456******1234", "one"),
        transaction("Netto", "two"),
        transaction("Netto", "two"),
        transaction("Shop", "refund", "CRDT"),
        transaction("Indbetaling fra konto", "repay", "CRDT"),
        transaction(
            "Transfer",
            "payment",
            "CRDT",
            bank_transaction_code={"description": "Payment received"},
        ),
        transaction("Shop", "pending", status="PDNG"),
        transaction(
            "Shop", "euro", transaction_amount={"currency": "EUR", "amount": "8"}
        ),
    ]
    monkeypatch.setattr(provider, "request", lambda *a, **kw: {"transactions": rows})
    monkeypatch.setattr(
        ledger,
        "norwegian",
        lambda _: (
            [ledger.purchase(DAY, "Netto", 1645), ledger.purchase(DAY, "Shop", -1645)],
            1,
            DAY,
            DAY,
        ),
    )

    def sync():
        statement = provider.statement(
            "card", {"uid": str(uuid4()), "name": CARD}, TODAY, "norwegian"
        )
        return ledger.ingest_statements([statement], True)[0]

    if pdf_first:
        assert ledger.ingest(b"%PDF-1", save=True)["added"] == 2
    result = sync()
    assert result["skipped"] == 4
    assert result["added"] == (1 if pdf_first else 3)
    if not pdf_first:
        assert ledger.ingest(b"%PDF-1", save=True)["duplicates"] == 2
    rows.reverse()
    assert sync()["added"] == 0
    book = ledger.ledger()
    assert sorted(r["cents"] for r in book["rows"]) == [-1645, 1645, 1645]
    assert all(r["day"] == DAY for r in book["rows"])
    assert "bank_ref" not in str(book)


def test_late_posting_and_credit_review(monkeypatch):
    earlier = (TODAY - timedelta(days=12)).isoformat()
    rows = [
        transaction("Shop", "late", transaction_date=earlier),
        transaction("", "unknown", "CRDT"),
    ]
    monkeypatch.setattr(provider, "request", lambda *a, **kw: {"transactions": rows})
    statement = provider.statement(
        "card",
        {"uid": str(uuid4()), "name": CARD, "through": TODAY.isoformat()},
        TODAY,
        "norwegian",
    )
    assert statement[3][0]["day"] == earlier
    assert statement[3][1]["excluded"]
    assert provider.expense(rows[1], "danske") is None


def test_daily_sync_continues_after_one_consent_is_revoked(client, monkeypatch):
    expires = (datetime.now(UTC) + timedelta(days=2)).isoformat()
    for key in ("danske", "norwegian"):
        account = {"uid": str(uuid4()), "selected": True, "name": key, "label": "DKK"}
        bank.write({"expires": expires, "accounts": {key: account}}, key)

    calls = []

    def request(method, path, **kwargs):
        calls.append(path)
        if path.startswith("/accounts/" + bank.read()["accounts"]["danske"]["uid"]):
            raise provider.ConsentExpired()
        return {"transactions": [transaction("Test shop", "sale")]}

    monkeypatch.setattr(provider, "request", request)
    bank.sync_due()
    assert bank.status("danske")["renew"]
    assert bank.status("norwegian")["last"]
    assert [row["account"] for row in ledger.ledger()["rows"]] == ["norwegian"]
    bank.sync_due()
    assert len(calls) == 2


@pytest.mark.parametrize(
    ("institution", "days"), [("danske", 400), ("norwegian", 1450)]
)
def test_custom_history_requires_approval_and_only_runs_once(
    client, monkeypatch, institution, days
):
    name = provider.BANKS[institution][0]
    start = (TODAY - timedelta(days=days)).isoformat()
    old = (TODAY - timedelta(days=days - 15)).isoformat()
    outside = (TODAY - timedelta(days=days + 1)).isoformat()
    auth = {}
    queries = []
    uid = str(uuid4())
    session = str(uuid4())
    ident = ledger.digest(("norwegian:" if institution == "norwegian" else "") + "hash")
    expires = (datetime.now(UTC) + timedelta(days=20)).isoformat()
    bank.write(
        {
            "session": session,
            "expires": expires,
            "accounts": {
                ident: {
                    "uid": uid,
                    "name": name,
                    "label": "DKK",
                    "selected": True,
                    "through": TODAY.isoformat(),
                }
            },
        },
        institution,
    )
    fail_page = True

    def request(method, path, **kwargs):
        if path == "/aspsps":
            return {
                "aspsps": [
                    {
                        "country": "DK",
                        "name": name,
                        "psu_types": ["personal"],
                        "maximum_consent_validity": 7776000,
                    }
                ]
            }
        if path == "/auth":
            auth.update(kwargs["json"])
            return {"url": "https://auth.enablebanking.com/ais/start"}
        if path == "/sessions":
            return {
                "session_id": session,
                "access": auth["access"],
                "aspsp": auth["aspsp"],
                "psu_type": "personal",
                "accounts": [
                    {"uid": uid, "currency": "DKK", "identification_hash": "hash"}
                ],
            }
        assert path == f"/accounts/{uid}/transactions"
        params = kwargs["params"]
        queries.append(params)
        if "strategy" not in params:
            return {"transactions": [transaction("Shop", "new")]}
        assert params["strategy"] == "longest" and params["date_from"] == start
        if not params.get("continuation_key"):
            return {
                "transactions": [
                    transaction(
                        "Old", "historic", booking_date=old, transaction_date=old
                    )
                ],
                "continuation_key": "page2",
            }
        if fail_page:
            raise provider.BankError("Midlertidig fejl")
        return {
            "transactions": [
                transaction("Shop", "new"),
                transaction(
                    "Before", "early", booking_date=outside, transaction_date=outside
                ),
            ]
        }

    monkeypatch.setattr(provider, "request", request)

    def post(action, first=start):
        return client.post(
            "/api/bank/" + action,
            params={"institution": institution},
            json={"history_from": first},
        )

    assert post("sync").status_code == 409
    assert post("connect", TODAY.isoformat()).status_code == 422
    assert post("connect", "bad").status_code == 422
    assert post("connect").is_success
    assert auth["access"]["transactions_extended_history"] is True
    assert (
        client.get(bank.CALLBACK, params={"code": "test", "state": auth["state"]})
        .headers["location"]
        .endswith("connected")
    )
    assert bank.status(institution)["history_from"] == start
    assert post("sync", outside).status_code == 409
    assert post("sync").status_code == 502
    assert ledger.ledger()["rows"] == []
    assert bank.status(institution)["history_from"] == start
    assert bank.sync(institution, automatic=True)["added"] == 1
    assert "strategy" not in queries[-1]
    fail_page = False
    result = post("sync").json()
    assert result == {"added": 1, "skipped": 1, "duplicates": 1, "oldest": {name: old}}
    assert ledger.ledger()["imports"][0]["start"] == old
    assert bank.status(institution)["history_from"] is None
    assert post("sync").status_code == 409
    assert post("sync", None).json()["duplicates"] == 1
    assert queries[-1]["date_from"] == (TODAY - timedelta(days=6)).isoformat()
    assert "strategy" not in queries[-1]


@pytest.mark.parametrize("pdf_first", [True, False])
def test_invoice_location_and_country_variants(client, monkeypatch, pdf_first):
    pdf = ["Cafe, Aarhus", "Cafe, Aarhus", "Butik,Odense", "Supermarked Bymidte"]
    api = [
        "Cafe Aarhus DK",
        "Cafe Aarhus DK",
        "Butik Odense DK",
        "Supermarked Bymidte Center Odense DK",
        "Cafe Vejle DK",
        "Cafe Aarhus DK",
    ]
    monkeypatch.setattr(
        ledger,
        "norwegian",
        lambda _: ([ledger.purchase(DAY, name, 1645) for name in pdf], 0, DAY, DAY),
    )
    entries = [transaction(name, str(i)) for i, name in enumerate(api)]
    monkeypatch.setattr(provider, "request", lambda *a, **kw: {"transactions": entries})
    account = {"uid": str(uuid4()), "name": CARD}

    def sync():
        st = provider.statement("card", account, TODAY, "norwegian")
        return ledger.ingest_statements([st], True)[0]

    if pdf_first:
        ledger.ingest(b"%PDF-one", save=True)
    assert sync()["added"] == len(api) - (len(pdf) if pdf_first else 0)
    assert ledger.ingest(b"%PDF-two")["added"] == 0
    assert ledger.ingest(b"%PDF-two", save=True)["added"] == 0
    entries.reverse()
    assert sync()["added"] == 0
    assert len(ledger.ledger()["rows"]) == len(api)
