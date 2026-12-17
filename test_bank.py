"""Danske Bank integration with ephemeral keys and synthetic responses only."""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

import bank
import enable_banking as provider
import ledger
from app import app

ORIGIN = "https://localhost:18443"


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.setenv("ENABLE_BANKING_APP_ID", str(uuid4()))
    monkeypatch.setenv("ENABLE_BANKING_KEY_FILE", str(tmp_path / "test.pem"))
    monkeypatch.setenv("ENABLE_BANKING_REDIRECT_URL", ORIGIN + bank.CALLBACK)
    monkeypatch.setattr(bank, "pending", {})
    monkeypatch.setattr(
        httpx, "request", lambda *a, **k: pytest.fail("unexpected network call")
    )
    return TestClient(app, base_url=ORIGIN, follow_redirects=False)


def test_signature_and_redaction(client, monkeypatch):
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    provider.key_file().write_bytes(
        key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
    )

    def request(method, url, **kwargs):
        assert method == "GET" and url == "https://api.enablebanking.com/aspsps"
        assert not kwargs["trust_env"] and not kwargs["follow_redirects"]
        token = kwargs["headers"]["Authorization"].removeprefix("Bearer ")
        claims = jwt.decode(
            token,
            key.public_key(),
            algorithms=["RS256"],
            audience="api.enablebanking.com",
            issuer="enablebanking.com",
        )
        assert claims["exp"] - claims["iat"] == 600
        assert jwt.get_unverified_header(token)["kid"]
        return httpx.Response(
            403,
            json={"code": 403, "message": "Application is not active. hidden_details"},
        )

    monkeypatch.setattr(httpx, "request", request)
    response = client.post("/api/bank/connect")
    assert response.status_code == 502 and "hidden_details" not in response.text
    assert "aktiv" in response.text.lower()
    provider.key_file().unlink()
    assert client.post("/api/bank/connect").status_code == 502


def test_disabled_and_bad_origin(client, monkeypatch):
    other = TestClient(app, base_url="https://other.invalid")
    assert other.post("/api/bank/connect").status_code == 502
    assert (
        client.post(
            "/api/bank/connect", headers={"origin": "https://other.invalid"}
        ).status_code
        == 403
    )
    monkeypatch.delenv("ENABLE_BANKING_APP_ID")
    assert not bank.status()["configured"]
    assert client.post("/api/bank/connect").status_code == 503
    assert client.get("/api/book").is_success


@pytest.mark.parametrize(
    "url",
    [
        None,
        "http://tilisy.enablebanking.com/ais/start",
        "https://tilisy.enablebanking.com.example.org/ais/start",
        "https://auth.enablebanking.com@example.org/ais/start",
        "https://other.enablebanking.com/ais/start",
        "https://auth.enablebanking.com:8888/ais/start",
        "https://tilisy.enablebanking.com/other",
    ],
)
def test_reject_unknown_login_address(client, monkeypatch, url):
    def fake(method, path, **kwargs):
        if path == "/aspsps":
            return {
                "aspsps": [
                    {
                        "country": "DK",
                        "name": "Danske Bank",
                        "psu_types": ["personal"],
                        "maximum_consent_validity": 86400,
                    }
                ]
            }
        assert path == "/auth"
        return {"url": url}

    monkeypatch.setattr(provider, "request", fake)
    res = client.post("/api/bank/connect")
    assert res.status_code == 502
    assert res.json() == {
        "detail": "Enable Banking returnerede en ukendt loginadresse."
    }
    assert not bank.pending and "set-cookie" not in res.headers


@pytest.mark.parametrize(
    "url",
    [
        "https://tilisy.enablebanking.com/ais/start?sessionid=example",
        "https://auth.enablebanking.com/ais/start?sessionid=example",
    ],
)
def test_consent_binding_and_selection(client, monkeypatch, url):
    consent = {}
    session_id, account_id = str(uuid4()), str(uuid4())

    def fake(method, path, **kwargs):
        if path == "/aspsps":
            return {
                "aspsps": [
                    {
                        "country": "DK",
                        "name": "Danske Bank",
                        "psu_types": ["personal"],
                        "maximum_consent_validity": 86400,
                    }
                ]
            }
        if path == "/auth":
            consent.update(kwargs["json"])
            return {"url": url}
        assert path == "/sessions" and kwargs["json"] == {"code": "example"}
        return {
            "session_id": session_id,
            "aspsp": consent["aspsp"],
            "access": consent["access"],
            "psu_type": "personal",
            "accounts": [
                {
                    "identification_hash": "opaque",
                    "uid": account_id,
                    "currency": "DKK",
                    "name": "Holder Example",
                    "details": "Daglig økonomi",
                    "account_id": {"iban": "DK00000000001234"},
                },
                {
                    "identification_hash": "other",
                    "uid": str(uuid4()),
                    "currency": "DKK",
                },
                {"currency": "EUR"},
            ],
        }

    monkeypatch.setattr(provider, "request", fake)
    res = client.post("/api/bank/connect", json={})
    assert res.json() == {"url": url}
    assert (
        res.is_success
        and "HttpOnly" in res.headers["set-cookie"]
        and "Secure" in res.headers["set-cookie"]
    )
    assert consent["redirect_url"] == ORIGIN + bank.CALLBACK
    assert consent["access"]["transactions"] and not consent["access"]["balances"]
    assert datetime.fromisoformat(consent["access"]["valid_until"]) <= datetime.now(
        UTC
    ) + timedelta(days=1)
    params = {"state": consent["state"], "code": "example"}

    def finish(c, p):
        return c.get(bank.CALLBACK, params=p).headers["location"]

    assert finish(
        TestClient(app, base_url=ORIGIN, follow_redirects=False), params
    ).endswith("invalid")
    assert finish(client, dict(params, state="danske.wrong")).endswith("invalid")
    assert finish(client, params) == "/#bank-connected"
    assert finish(client, params).endswith("invalid")
    assert bank.path().stat().st_mode & 0o777 == 0o600
    public = client.get("/api/book").json()["banks"]["danske"]
    for secret in (session_id, account_id, "opaque", "DK000000", "example"):
        assert secret not in str(public)
    a, b = public["accounts"]
    assert a["label"] == "Daglig økonomi · DKK · •••• 1234"
    assert not a["selected"] and bank.sync(automatic=True) is None

    def select(names):
        return client.put("/api/bank/accounts", json={"accounts": names})

    assert select({"wrong": "Budget"}).status_code == 409
    assert select({a["id"]: "A", b["id"]: " a "}).status_code == 422
    assert select({a["id"]: "Budget"}).is_success
    saved = bank.status()["accounts"][0]
    assert saved["name"] == "Budget" and saved["label"] == a["label"]
    assert select({}).is_success
    assert not bank.read()["accounts"][a["id"]]["selected"]


def tx(ref, title="Netto", **kwargs):
    return {
        "entry_reference": ref,
        "status": "BOOK",
        "booking_date": datetime.now(UTC).date().isoformat(),
        "transaction_amount": {"amount": "10.03", "currency": "DKK"},
        "remittance_information": [title],
        "credit_debit_indicator": "DBIT",
        **kwargs,
    }


def connected(*aliases):
    accounts = {
        str(i): {"uid": str(uuid4()), "name": name, "label": "DKK", "selected": True}
        for i, name in enumerate(aliases)
    }
    bank.write(
        {
            "accounts": accounts,
            "session": str(uuid4()),
            "expires": (datetime.now(UTC) + timedelta(days=2)).isoformat(),
        }
    )
    return accounts


@pytest.mark.parametrize("csv_first", [True, False])
def test_csv_overlap_pagination_and_repeated_purchases(client, monkeypatch, csv_first):
    connected("Budget")
    csv = ("Dato;Tekst;Beløb\n" + tx("1")["booking_date"] + ";Netto;-10,03\n").encode()
    if csv_first:
        ledger.ingest(csv, "Budget", True)

    def fake(method, path, params):
        assert params["transaction_status"] == "BOOK"
        if "continuation_key" not in params:
            return {
                "transactions": [
                    tx("1"),
                    tx("2"),
                    tx("3", status="PDNG"),
                    tx("4", credit_debit_indicator="CRDT"),
                ],
                "continuation_key": "page2",
            }
        assert params["continuation_key"] == "page2"
        return {
            "transactions": [
                tx("2"),
                tx("5", "Bank Norwegian"),
                tx("6", transaction_amount={"currency": "EUR", "amount": "2"}),
            ]
        }

    monkeypatch.setattr(provider, "request", fake)
    result = bank.sync(automatic=True)
    assert result == {
        "added": 3 - int(csv_first),
        "duplicates": 1 + int(csv_first),
        "skipped": 3,
    }
    assert bank.sync(automatic=True) is None
    assert ledger.ingest(csv, "budget", True)["added"] == 0
    assert client.post("/api/bank/sync").json()["added"] == 0
    assert (
        client.put("/api/bank/accounts", json={"accounts": {"0": "New"}}).status_code
        == 422
    )
    rows = ledger.ledger()["rows"]
    assert len(rows) == 3 and sum(r["cents"] for r in rows if not r["excluded"]) == 2006
    assert sum(r["category"] == "Groceries" for r in rows) == 2
    monkeypatch.setattr(
        provider,
        "request",
        lambda *a, **k: {"transactions": [tx("1", "New text"), tx("7")]},
    )
    assert bank.sync()["added"] == 1


def test_page_failure_atomic_and_expired(client, monkeypatch):
    accounts = connected("A", "B")

    def fake(method, path, params):
        if accounts["1"]["uid"] in path:
            raise provider.BankError("Midlertidig fejl")
        return {"transactions": [tx("1")]}

    monkeypatch.setattr(provider, "request", fake)
    assert client.post("/api/bank/sync").status_code == 502
    assert not ledger.ledger()["rows"] and bank.read()["accounts"] == accounts
    assert bank.sync(automatic=True) is None

    def revoke(*args, **kwargs):
        raise provider.ConsentExpired()

    monkeypatch.setattr(provider, "request", revoke)
    assert client.post("/api/bank/sync").status_code == 502
    assert bank.status()["renew"]
    assert client.delete("/api/bank").is_success and not bank.path().exists()


def test_tunnel_forwards_browser_consent_and_rejects_other_origins():
    import asyncio

    from automation.bank_tunnel import bridge

    async def check():
        def backend(request):
            assert request.headers["host"] == "localhost:18443"
            assert request.headers["x-forwarded-proto"] == "https"
            assert "x-forwarded-host" not in request.headers
            if request.url.path == "/api/bank/connect":
                assert request.method == "POST"
                return httpx.Response(
                    200,
                    headers={
                        "set-cookie": "sample=test; Path=/api/bank/callback; HttpOnly; Secure; SameSite=Lax"
                    },
                )
            assert request.url.params["state"] == "abc+123"
            assert request.headers["cookie"] == "sample=test"
            return httpx.Response(
                303,
                headers={"location": "/#bank-connected", "cache-control": "no-store"},
            )

        async with (
            httpx.AsyncClient(transport=httpx.MockTransport(backend)) as upstream,
            httpx.AsyncClient(
                transport=httpx.ASGITransport(app=bridge(upstream)), base_url=ORIGIN
            ) as browser,
        ):
            assert (
                await browser.post(
                    "/api/bank/connect", headers={"origin": "https://other.invalid"}
                )
            ).status_code == 403
            assert (
                await browser.get("/", headers={"host": "other.invalid"})
            ).status_code == 403
            response = await browser.post(
                "/api/bank/connect",
                headers={"origin": ORIGIN, "x-forwarded-host": "other.invalid"},
            )
            assert "HttpOnly" in response.headers["set-cookie"]
            callback = await browser.get("/api/bank/callback?state=abc%2B123")
            assert (
                callback.status_code == 303
                and callback.headers["location"] == "/#bank-connected"
            )
            assert callback.headers["cache-control"] == "no-store"

    asyncio.run(check())


def test_lan_links_to_registered_setup_without_starting_consent(client):
    lan = TestClient(app, base_url="http://fjord.invalid:18088")
    banks = lan.get("/api/book").json()["banks"]
    assert {b["setup_origin"] for b in banks.values()} == {ORIGIN}
    for key in banks:
        response = lan.post("/api/bank/connect", params={"institution": key})
        assert response.status_code == 502
        assert ORIGIN + "/#bank-setup" in response.json()["detail"]
        assert "set-cookie" not in response.headers
    assert not bank.pending


@pytest.mark.parametrize(
    "address",
    [
        "https://user:example@localhost:18443/api/bank/callback",
        ORIGIN + bank.CALLBACK + "?code=example",
        ORIGIN + bank.CALLBACK + "#example",
        ORIGIN + "/other",
        "https://[broken/api/bank/callback",
        "http://fjord.invalid/api/bank/callback",
        "javascript:alert(1)",
    ],
)
def test_bad_setup_urls_are_never_published(client, monkeypatch, address):
    monkeypatch.setenv("ENABLE_BANKING_REDIRECT_URL", address)
    result = client.get("/api/book").json()["banks"]
    assert all(b["setup_origin"] is None for b in result.values())
    assert client.post("/api/bank/connect").status_code == 502


@pytest.mark.parametrize("file_first", [True, False])
def test_transfer_alias_preserves_occurrences_and_account(
    client, monkeypatch, file_first
):
    connected("Budget")
    title = "Transf. t 1234567890"
    day = tx("a")["booking_date"]
    csv = f"Dato;Tekst;Beløb\n{day};Overført til: 1234567890;-10,03\n".encode()
    if file_first:
        ledger.ingest(csv, "Budget", True)
    entries = [tx("a", title), tx("b", title), tx("c", "Transf. t 1234567891")]
    monkeypatch.setattr(provider, "request", lambda *a, **k: {"transactions": entries})
    assert bank.sync()["added"] == 3 - int(file_first)
    assert ledger.ingest(csv, "Budget", True)["added"] == 0
    assert ledger.ingest(csv, "Other", True)["added"] == 1
    assert bank.sync()["added"] == 0
    rows = ledger.ledger()["rows"]
    assert len(rows) == 4 and all(r["excluded"] == "Transfer" for r in rows)


def test_bank_label_separate_from_import_alias(client):
    item = {
        "name": "Holder Example",
        "details": "  Daglig   økonomi ",
        "account_id": {"iban": "DK00000000001234"},
    }
    assert provider.account_label(item, "hash") == "Daglig økonomi · DKK · •••• 1234"
    item["details"] = "DK00 0000 0000 1234"
    assert provider.account_label(item, "hash") == "DKK · •••• 1234"
    item.update(details=None, cash_account_type="CARD", product="Visa")
    assert provider.account_label(item, "hash") == "Visa · Kort · DKK · •••• 1234"
