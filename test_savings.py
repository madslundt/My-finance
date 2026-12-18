import pytest
from fastapi.testclient import TestClient

import ledger
from app import app


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    return TestClient(app)


def bank(account, *rows):
    data = ("Dato;Tekst;Beløb\n" + "\n".join(rows)).encode()
    ledger.ingest(data, account, True)


def sources(client):
    return client.get("/api/book").json()["savings"]


def save(client, changes):
    return client.patch("/api/savings", json={"changes": changes})


def test_confirmed_pairs_count_once_and_follow_import_removal(client):
    bank("Løn", "02.03.2026;Til Reserve;-100", "04.03.2026;Fra Reserve;20")
    bank("Reserve", "02.03.2026;Fra Løn;100", "04.03.2026;Til Løn;-20")
    data = sources(client)
    keys = {v["name"]: k for k, v in data["accounts"].items()}
    assert data["groups"] == {}
    assert sorted(data["transfers"], key=lambda r: r["day"]) == [
        {
            "day": "2026-03-02",
            "sender": keys["Løn"],
            "recipient": keys["Reserve"],
            "cents": 10000,
        },
        {
            "day": "2026-03-04",
            "sender": keys["Reserve"],
            "recipient": keys["Løn"],
            "cents": 2000,
        },
    ]
    assert save(client, {keys["Reserve"]: "account"}).is_success
    assert sources(client)["accounts"][keys["Reserve"]]["selected"]
    assert not ledger.ledger()["rows"]
    assert ledger.report("2026-03")["total"] == 0
    assert client.delete("/api/import/2").is_success
    assert sources(client)["transfers"] == []


def test_only_excluded_debits_group_by_account_and_full_text(client):
    bank(
        "Løn",
        "02.03.2026;Reserve;-100",
        "03.03.2026;Shop;-55",
        "03.03.2026;Bank Norwegian;-200",
        "03.03.2026;Salary;400",
    )
    assert sources(client)["groups"] == {}
    assert client.patch(
        "/api/expense/1",
        json={"category": "Travel", "exclude": True, "remember_exclusion": True},
    ).is_success
    (key,) = sources(client)["groups"]
    before = ledger.ledger()
    assert save(client, {key: "cash"}).is_success
    assert ledger.ledger() == before
    bank("Løn", "03.04.2026;RESERVE;-150", "04.04.2026;Reserve ekstra;-10")
    bank("Fælles", "03.04.2026;Reserve;-50")
    data = sources(client)
    assert len(data["groups"]) == 2
    assert data["groups"][key]["kind"] == "cash"
    assert [r["cents"] for r in data["groups"][key]["rows"]] == [15000, 10000]
    assert sum(bool(g["kind"]) for g in data["groups"].values()) == 1
    assert "Salary" not in str(data)
    assert save(client, {key: "account"}).status_code == 422
    assert save(client, {key: "withdraw", "missing": "cash"}).status_code == 409
    assert sources(client) == data
    assert save(client, {key: ""}).is_success
    assert sources(client)["groups"][key]["kind"] == ""
    assert ledger.report("2026-03")["total"] == 5500


def test_transaction_savings_is_individual_and_atomic(client):
    bank("Løn", "02.03.2026;Reserve;-100", "03.03.2026;Reserve;-50")
    edit = {"category": "Travel", "exclude": True, "savings": "cash"}
    assert client.patch("/api/expense/1", json=edit).is_success
    book = client.get("/api/book").json()
    (group,) = book["savings"]["groups"].values()
    assert group["kind"] == ""
    assert group["rows"] == [{"day": "2026-03-02", "cents": 10000, "kind": "cash"}]
    assert book["rows"][1]["savings"] == {"default": "", "override": "cash"}
    assert book["reports"]["2026-03"]["total"] == 5000
    assert not book["rules"]
    assert (
        client.patch("/api/expense/2", json={**edit, "exclude": False}).status_code
        == 422
    )
    assert (
        client.patch("/api/expense/2", json={**edit, "category": "Missing"}).status_code
        == 422
    )
    assert (
        client.patch("/api/expense/2", json={**edit, "savings": "account"}).status_code
        == 422
    )
    assert client.get("/api/book").json()["rows"] == book["rows"]
    assert client.patch("/api/expenses", json={"ids": [1], "exclude": False}).is_success
    assert not sources(client)["groups"]
    with ledger.database() as db:
        assert not db.execute("SELECT * FROM savings_entries").fetchall()


def test_individual_savings_override_clear_and_inherit(client):
    bank("Løn", "02.03.2026;Til konto Reserve;-100", "03.03.2026;Til konto Reserve;-50")
    (key,) = sources(client)["groups"]
    assert save(client, {key: "cash"}).is_success
    for kind in ("invest", "", None):
        assert client.patch(
            "/api/expense/1",
            json={"category": "Travel", "exclude": True, "savings": kind},
        ).is_success
        assert client.patch(
            "/api/expense/1", json={"category": "Other", "exclude": True}
        ).is_success
        data = client.get("/api/book").json()
        group = data["savings"]["groups"][key]
        assert group["kind"] == "cash"
        assert "kind" not in group["rows"][0]
        assert group["rows"][1].get("kind") == kind
        assert data["rows"][1]["savings"] == {"default": "cash", "override": kind}
        assert data["rows"][1]["excluded"] == "Transfer"
    assert client.patch(
        "/api/expense/1",
        json={"category": "Other", "exclude": True, "savings": "invest"},
    ).is_success
    assert client.delete("/api/import/1").is_success
    with ledger.database() as db:
        assert not db.execute("SELECT * FROM savings_entries").fetchall()


def test_card_repayments_are_not_savings(client):
    bank("Løn", "02.03.2026;Bank Norwegian;-100")
    assert "savings" not in client.get("/api/book").json()["rows"][0]
    assert (
        client.patch(
            "/api/expense/1",
            json={"category": "Travel", "exclude": True, "savings": "cash"},
        ).status_code
        == 422
    )


def test_recurring_savings_applies_across_accounts_and_imports(client):
    bank(
        "Fælles",
        "01.01.2025;Månedsopsparing;-50",
        "02.01.2025;Månedsopsparing ferie;-20",
    )
    bank("Løn", "03.02.2026;MÅNEDSOPSPARING;-100")
    assert client.patch(
        "/api/expense/1",
        json={"category": "Travel", "exclude": True, "savings": "invest"},
    ).is_success
    change = {
        "category": "Other",
        "exclude": True,
        "savings": "cash",
        "remember_savings": True,
    }
    assert client.patch("/api/expense/3", json=change).is_success
    data = client.get("/api/book").json()
    assert data["savings"]["rules"] == [{"merchant": "MÅNEDSOPSPARING", "kind": "cash"}]
    assert not data["rules"]
    assert [(r["excluded"], r["savings"]["override"]) for r in data["rows"]] == [
        ("Rule", "cash"),
        ("", None),
        ("Manual", "cash"),
    ]
    assert data["rows"][-1]["category"] == "Travel"
    assert ledger.report("2025-01")["total"] == 2000
    future = "Dato;Tekst;Beløb\n03.04.2026;månedsopsparing;-125".encode()
    preview = ledger.ingest(future, "Ny")
    assert preview["total"] == 0 and preview["rows"][0]["excluded"] == "Rule"
    assert sources(client) == data["savings"]
    assert ledger.ingest(future, "Ny", True)["total"] == 0
    assert client.get("/api/book").json()["rows"][0]["savings"]["override"] == "cash"
    assert client.patch(
        "/api/expense/1", json={**change, "savings": "invest"}
    ).is_success
    assert [r["kind"] for r in sources(client)["rules"]] == ["invest"]
    assert all(
        r["kind"] == "invest"
        for g in sources(client)["groups"].values()
        for r in g["rows"]
    )
    assert client.patch(
        "/api/expense/4", json={"category": "Other", "exclude": True, "savings": ""}
    ).is_success
    assert ledger.ingest(future, "Ny", True)["duplicates"] == 1
    assert client.get("/api/book").json()["rows"][0]["savings"]["override"] == ""
    assert client.patch(
        "/api/savings", json={"changes": {}, "stop": ["Månedsopsparing"]}
    ).is_success
    assert not sources(client)["rules"]
    assert ledger.ingest(future, "Senere")["total"] == 12500
    assert ledger.report("2026-02")["total"] == 0
    assert client.get("/api/book").json()["rows"][1]["savings"]["override"] == "invest"


def test_recurring_savings_validates_and_rolls_back(client):
    bank("Løn", "01.03.2026;Reserve;-200", "03.03.2026;Reserve;-250")
    change = {
        "category": "Travel",
        "exclude": True,
        "savings": "cash",
        "remember_savings": True,
    }
    before = client.get("/api/book").json()
    for patch in (
        {"savings": None},
        {"savings": ""},
        {"exclude": False},
        {"remember": True},
        {"remember_exclusion": True},
        {"category": "Missing"},
    ):
        assert (
            client.patch("/api/expense/1", json={**change, **patch}).status_code == 422
        )
    after = client.get("/api/book").json()
    for key in ("rows", "savings", "rules"):
        assert after[key] == before[key]
    assert client.patch("/api/expense/1", json=change).is_success
    day = "2026-06-01"
    card = ledger.purchase(day, "Reserve", 10000)
    ledger.ingest_statements(
        [("Bank Norwegian", "Kort", "sample", [card], 0, day, day)], True
    )
    row = client.get("/api/book").json()["rows"][0]
    assert not row["excluded"] and "savings" not in row
