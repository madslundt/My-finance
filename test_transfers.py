"""Transfers are hidden only when the two booked entries corroborate each other."""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

import bank
import enable_banking as provider
import ledger
from app import app, find_expenses, spending_months


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    return TestClient(app)


def csv(*rows):
    return ("Dato;Tekst;Beløb;Status\n" + "\n".join(rows)).encode()


OUT = "04.01.2026;Til Opsparing;-100,00;Bogført"
IN = "04.01.2026;Overført fra: LØN;100;Bogført"
SHOP = "04.01.2026;Netto;-100;Bogført"


@pytest.mark.parametrize("incoming_first", [False, True])
def test_transfer_preview_save_retry_and_undo(client, incoming_first):
    def upload(account, save):
        data = csv(IN) if account == "Opsparing" else csv(OUT, SHOP)
        result = client.post(
            "/api/import",
            files={"file": ("file.csv", data)},
            data={"account": account, "save": save},
        )
        assert result.is_success
        return result.json()

    accounts = ["Løn", "Opsparing"]
    if incoming_first:
        accounts.reverse()
    for account in accounts:
        before = ledger.ledger()
        preview = upload(account, False)
        assert preview["can_save"] and ledger.ledger() == before
        if account == "Opsparing":
            assert preview["rows"] == [] and preview["total"] == 0
        elif incoming_first:
            assert [r["merchant"] for r in preview["rows"]] == ["Netto"]
        saved = upload(account, True)
        assert saved == {**preview, "rows": []}
        assert not upload(account, False)["can_save"]

    book = client.get("/api/book").json()
    assert [r["merchant"] for r in book["rows"]] == ["Netto"]
    assert sum(i["n"] for i in book["imports"]) == 1
    assert sum(i["total"] for i in book["imports"]) == 10000
    assert book["reports"]["2026-01"]["total"] == 10000
    assert find_expenses("2026-01")["count"] == 1
    receipt = next(i for i in book["imports"] if i["account"] == "Opsparing")
    assert client.delete(f"/api/import/{receipt['id']}").is_success
    assert ledger.report("2026-01")["total"] == 20000
    upload("Opsparing", True)
    assert ledger.report("2026-01")["total"] == 10000


@pytest.mark.parametrize(
    "outgoing, incoming",
    [
        ([SHOP], ["04.01.2026;Løn;100;Bogført"]),
        ([SHOP], [IN]),
        ([OUT], ["04.01.2026;Fra Andre;100;Bogført"]),
        ([OUT], [IN.replace("04.", "05.")]),
        ([OUT], [IN.replace(";100;", ";100,01;")]),
        ([OUT], [IN.replace("Bogført", "Reserveret")]),
        ([OUT], [IN, IN]),
        ([OUT, OUT], [IN]),
        ([OUT.replace("Til Opsparing", "Internal transfer")], [IN]),
    ],
)
def test_uncertain_payments_stay_visible(client, outgoing, incoming):
    ledger.ingest(csv(*outgoing), "Løn", True)
    ledger.ingest(csv(SHOP.replace("-100", "-1"), *incoming), "Opsparing", True)
    assert len(ledger.ledger()["rows"]) == len(outgoing) + 1
    assert ledger.report("2026-01")["total"] == 100 + sum(
        10000 for r in outgoing if "Internal transfer" not in r
    )


def test_same_account_and_card_refunds_do_not_cancel(client):
    ledger.ingest(csv(OUT.replace("Opsparing", "Løn"), IN, OUT), "Løn", True)
    refund = ledger.purchase("2026-01-04", "Fra Løn", -10000)
    ledger.ingest_statements(
        [
            (
                "Bank Norwegian",
                "Opsparing",
                "invoice",
                [refund],
                0,
                refund["day"],
                refund["day"],
            )
        ],
        True,
    )
    assert len(ledger.ledger()["rows"]) == 3
    assert ledger.report("2026-01")["total"] == 10000


def test_transfer_hidden_from_rules_and_stale_edits(client):
    ledger.ingest(csv(OUT.replace("Til", "Overført til:")), "Løn", True)
    row = ledger.ledger()["rows"][0]
    assert row["excluded"] == "Transfer"
    ledger.ingest(csv(IN), "Opsparing", True)
    assert not ledger.ledger()["rows"]
    assert not any(i["excluded"] or i["n"] for i in ledger.ledger()["imports"])
    assert not spending_months()
    plan = {
        "action": "rule",
        "pattern": "Opsparing",
        "category": "Travel",
        "scope": "all",
    }
    assert client.post("/api/categories/preview", json=plan).json()["matches"] == 0
    assert (
        client.patch(
            f"/api/expense/{row['id']}", json={"category": "Travel", "exclude": False}
        ).status_code
        == 404
    )


def test_legacy_reimport_indexes_debits_and_recovers_skipped_credits(client):
    ledger.ingest(csv(OUT), "Løn", True)
    ledger.ingest(csv(IN, SHOP), "Opsparing", True)
    with ledger.database() as db:
        db.execute("DELETE FROM transfer_receipts")
        db.execute("DELETE FROM transfer_payments")
        db.execute("PRAGMA user_version=3")
    assert ledger.report("2026-01")["total"] == 20000
    assert ledger.ingest(csv(IN, SHOP), "Opsparing", True)["added"] == 0
    assert ledger.report("2026-01")["total"] == 10000
    assert len(ledger.ledger()["imports"]) == 2


def test_bank_sync_requires_complete_reciprocal_identifiers(client, monkeypatch):
    monkeypatch.setattr(bank, "configured", lambda: True)
    sender = {"iban": "DK00 1111 2222 3333 44"}
    receiver = {"iban": "DK0099992222333344"}
    accounts = {
        name: {
            "uid": str(uuid4()),
            "selected": True,
            "name": name,
            "label": name,
            "account_keys": provider.account_keys(number),
        }
        for name, number in (("Løn", sender), ("Opsparing", receiver))
    }
    now = datetime.now(UTC)
    bank.write({"accounts": accounts, "expires": (now + timedelta(days=1)).isoformat()})

    def tx(ref, title, direction, **kwargs):
        return {
            "status": "BOOK",
            "booking_date": now.date().isoformat(),
            "transaction_amount": {"amount": "100.00", "currency": "DKK"},
            "entry_reference": ref,
            "credit_debit_indicator": direction,
            "remittance_information": [title],
            **kwargs,
        }

    credit = tx("c", "Incoming", "CRDT", debtor_account=sender)
    debit = tx("d", "Move money", "DBIT", creditor_account=receiver)
    other = tx("shop", "Netto", "DBIT")

    def request(method, path, **kwargs):
        return {
            "transactions": [credit, credit]
            if accounts["Opsparing"]["uid"] in path
            else [debit, other]
        }

    monkeypatch.setattr(provider, "request", request)
    assert bank.sync()["added"] == 1
    assert bank.sync()["added"] == 0
    assert [r["merchant"] for r in ledger.ledger()["rows"]] == ["Netto"]
    assert "Incoming" not in str(ledger.ledger())
    assert accounts["Løn"]["account_keys"][0] not in str(client.get("/api/book").json())
    with ledger.database() as db:
        assert db.execute("SELECT COUNT(*) FROM transfer_receipts").fetchone()[0] == 1
    receipt = next(i for i in ledger.ledger()["imports"] if i["account"] == "Opsparing")
    assert client.delete(f"/api/import/{receipt['id']}").is_success
    credit.update(
        debtor_account={"iban": "DK0077772222333344"},
        remittance_information=["Fra Løn"],
    )
    bank.sync()
    assert len(ledger.ledger()["rows"]) == 2


def test_masked_digits_are_not_account_evidence(client):
    ledger.ingest(csv(OUT.replace("Opsparing", "1234")), "Løn", True)
    ledger.ingest(csv(IN), "1234", True)
    assert ledger.report("2026-01")["total"] == 10000


def test_only_transfer_in_batch_and_later_ambiguity(client):
    statements = [
        ledger.parse_statement(csv(OUT), "Løn"),
        ledger.parse_statement(csv(IN), "Opsparing"),
    ]
    preview = ledger.ingest_statements(statements)
    assert all(
        r["can_save"] and not r["rows"] and r["added"] == r["total"] == 0
        for r in preview
    )
    assert not ledger.ledger()["imports"]
    ledger.ingest_statements(statements, True)
    assert not ledger.ledger()["rows"]
    ledger.ingest(csv(IN, IN), "Opsparing", True)
    assert ledger.report("2026-01")["total"] == 10000
    extra = ledger.ledger()["imports"][0]["id"]
    assert client.delete(f"/api/import/{extra}").is_success
    assert not ledger.ledger()["rows"]


def test_bank_identifier_can_disprove_an_earlier_text_match(client):
    ledger.ingest(csv(OUT), "Løn", True)
    ledger.ingest(csv(IN), "Opsparing", True)
    assert not ledger.ledger()["rows"]
    day = "2026-01-04"
    debit = ledger.bank_purchase(day, "Til Opsparing", 10000)
    debit.update(bank_ref="ref", peer="Anden konto")
    statement = ("Danske Bank", "Løn", "sync", [debit], 0, day, day)
    ledger.ingest_statements([statement], True)
    assert ledger.report("2026-01")["total"] == 10000
    ledger.ingest(csv(OUT, SHOP), "Løn", True)
    assert ledger.report("2026-01")["total"] == 20000


def test_receiving_bank_can_disprove_an_earlier_text_match(client):
    ledger.ingest(csv(OUT), "Løn", True)
    ledger.ingest(csv(IN), "Opsparing", True)
    assert not ledger.ledger()["rows"]
    day = "2026-01-04"
    credit = ledger.bank_credit(day, "Overført fra: LØN", 10000)
    credit.update(bank_ref="ref", peer="Anden konto")
    statement = ("Danske Bank", "Opsparing", "sync", [credit], 0, day, day)
    ledger.ingest_statements([statement], True)
    assert ledger.report("2026-01")["total"] == 10000
    ledger.ingest(csv(IN, SHOP), "Opsparing", True)
    assert ledger.report("2026-01")["total"] == 20000
    bank_batch = next(
        i for i in ledger.ledger()["imports"] if i["source"] == "Danske Bank"
    )
    assert client.delete(f"/api/import/{bank_batch['id']}").is_success
    assert ledger.report("2026-01")["total"] == 10000


def test_bank_domestic_identifiers_require_unique_accounts():
    def selected(name, registration):
        number = {
            "iban": "DK00" + registration + "1234567890",
            "other": {
                "scheme_name": "BBAN",
                "identification": registration + "1234567890",
            },
        }
        return name, {"name": name, "account_keys": provider.account_keys(number)}

    first = selected("Budget", "1111")
    second = selected("Løn", "2222")

    def resolve(accounts, number):
        row = {"credit": 10000}
        item = {"remittance_information": ["Transf. f 1234567890"]}
        if number:
            item["debtor_account"] = {
                "other": {"scheme_name": "BANK", "identification": number}
            }
        provider.transfer_peer(item, row, bank.transfer_peers(accounts))
        return row["peer"]

    assert resolve([first], None) == "Budget"
    assert resolve([first], "1234567890") == "Budget"
    assert resolve([first], "2222 1234567890") is None
    assert resolve([first, second], "2222 1234567890") == "Løn"
    assert resolve([first, second], "1234567890") is None
    assert resolve([first, second], None) is None
    assert resolve([first], "7890") is None
