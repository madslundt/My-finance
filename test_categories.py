import json
import sqlite3

import pytest
from fastapi.testclient import TestClient

import ledger
from app import app
from categories import DEFAULTS


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    return TestClient(app)


def record(text, day="01.03.2026"):
    return f"Dato;Tekst;Beløb\n{day};{text};-27,50".encode()


def commit(client, **plan):
    preview = client.post("/api/categories/preview", json=plan)
    assert preview.status_code == 200, preview.text
    report = preview.json()
    result = client.post(
        "/api/categories/confirm", json={"plan": plan, "token": report["token"]}
    )
    assert result.status_code == 200, result.text
    assert result.json()["count"] == len(report["rows"])
    return report


def test_legacy_migration(client, tmp_path):
    with sqlite3.connect(tmp_path / "fjord.sqlite") as db:
        db.execute("CREATE TABLE rules(merchant TEXT PRIMARY KEY,category TEXT)")
        db.execute("INSERT INTO rules VALUES('ølbutik','Groceries')")
    assert ledger.ingest(record("ØLBUTIK"))["rows"][0]["category"] == "Groceries"
    assert ledger.ledger()["rules"][0]["kind"] == "exact"
    assert len(ledger.ledger()["rules"]) == 1


def test_preview_is_read_only_and_confirmation_expires(client):
    ledger.ingest(record("Kiosk"), save=True)
    plan = {"action": "rule", "name": "Snacks", "pattern": "kiosk", "scope": "all"}
    before = ledger.ledger()
    response = client.post("/api/categories/preview", json=plan).json()
    assert len(response["rows"]) == 1
    assert ledger.ledger() == before
    ledger.ingest(record("Kiosk", "02.03.2026"), save=True)
    stale = client.post(
        "/api/categories/confirm", json={"plan": plan, "token": response["token"]}
    )
    assert stale.status_code == 409
    assert "Snacks" not in ledger.ledger()["categories"]
    assert not ledger.ledger()["rules"]
    assert len(commit(client, **plan)["rows"]) == 2


def test_priority_scopes_and_imports(client):
    for text in ("Dyrlæge", "Dyrlæge Vest", "Netto Dyrlæge", "Til konto Dyrlæge"):
        ledger.ingest(record(text), save=True)
    before = ledger.ledger()
    assert not commit(client, action="rule", pattern="DYRLÆGE", name="Kæledyr")["rows"]
    assert ledger.ledger()["rows"] == before["rows"]
    assert ledger.ingest(record("Dyrlæge Øst"))["rows"][0]["category"] == "Kæledyr"
    commit(client, action="rule", kind="suffix", pattern="læge vest", category="Travel")
    commit(
        client, action="rule", kind="prefix", pattern="Dyrlæge V", category="Leisure"
    )
    commit(
        client,
        action="rule",
        kind="exact",
        pattern="Dyrlæge Vest",
        category="Health & care",
    )
    assert (
        ledger.ingest(record("DYRLÆGE VEST", "03.03.2026"))["rows"][0]["category"]
        == "Health & care"
    )
    commit(client, action="apply_all", scope="uncategorized")
    data = ledger.ledger()
    cats = {r["merchant"]: r["category"] for r in data["rows"]}
    assert cats["Dyrlæge Vest"] == "Health & care"
    assert cats["Dyrlæge"] == "Kæledyr"
    assert cats["Netto Dyrlæge"] == "Groceries"
    assert len(commit(client, action="apply_all", scope="all")["rows"]) == 1
    assert ledger.report("2026-03")["total"] == 8250
    assert [r["excluded"] for r in ledger.ledger()["rows"]] == [
        r["excluded"] for r in before["rows"]
    ]


def test_catalog_edits_and_reassignment(client):
    ledger.ingest(record("Shop"), save=True)
    commit(client, action="category", name="Cykel")
    commit(client, action="rule", pattern="Shop", category="Cykel", scope="all")
    commit(client, action="category", category="Cykel", name="Cykler")
    assert ledger.ledger()["rules"][0]["category"] == "Cykler"
    assert ledger.ledger()["rows"][0]["category"] == "Cykler"
    commit(client, action="category", category="Transport", name="På farten")
    assert ledger.report("2026-03")["category_labels"]["Transport"] == "På farten"
    commit(client, action="delete_category", category="Cykler", replacement="Transport")
    assert ledger.ledger()["rules"][0]["category"] == "Transport"
    assert ledger.ledger()["rows"][0]["category"] == "Transport"
    assert "Cykler" not in ledger.ledger()["categories"]
    commit(
        client, action="rule", rule_id=1, pattern="Shop", category="Other", scope="all"
    )
    commit(client, action="delete_rule", rule_id=1)
    assert ledger.ledger()["rows"][0]["category"] == "Other"
    assert not ledger.ledger()["rules"]


def test_validation_and_existing_edit(client):
    ledger.ingest(record("Cafe"), save=True)
    assert client.patch(
        "/api/expense/1",
        json={"category": "Travel", "exclude": False, "remember": True},
    ).is_success
    assert ledger.ledger()["rules"][0]["pattern"] == "Cafe"
    for plan in [
        {"action": "rule", "kind": "exact", "pattern": "cAFe", "category": "Other"},
        {"action": "rule", "kind": "contains", "pattern": "  ", "category": "Other"},
        {"action": "category", "name": "dagligvarer"},
        {"action": "category", "name": "  "},
        {"action": "delete_category", "category": "Groceries", "replacement": "Other"},
        {"action": "apply_all", "scope": "future"},
    ]:
        assert client.post("/api/categories/preview", json=plan).status_code == 422
    assert ledger.ledger()["labels"] == DEFAULTS


@pytest.mark.parametrize("manage", [True, False])
def test_chat_drafts_never_write(client, monkeypatch, manage):
    monkeypatch.setenv("LLM_BASE_URL", "http://model.example/v1")
    monkeypatch.setenv("LLM_MODEL", "test")

    def reply(self, messages):
        if not messages[0]["content"].startswith("You draft"):
            return "[CATEGORY_DRAFT]"
        return json.dumps(
            {
                "action": "rule",
                "category": "Dagligvarer",
                "pattern": "Kiosk",
                "scope": "all",
            }
        )

    monkeypatch.setattr("model_config.Connection.complete", reply)
    ledger.ingest(record("Kiosk"), save=True)
    body = {
        "manage": manage,
        "base_url": "http://model.example/v1",
        "model": "test",
        "start": "2026-03-01",
        "end": "2026-03-31",
        "previous_start": "2026-02-01",
        "messages": [
            {
                "role": "user",
                "content": "Kategorisér Kiosk som dagligvarer, også tidligere køb.",
            }
        ],
    }
    plan = client.post("/api/chat", json=body).json()["proposal"]
    assert plan["category"] == "Groceries"
    assert not ledger.ledger()["rules"]
    assert ledger.ledger()["rows"][0]["category"] == "Uncategorised"
    commit(client, **plan)
    assert ledger.ledger()["rows"][0]["category"] == "Groceries"
    monkeypatch.setattr(
        "model_config.Connection.complete", lambda *_: '{"action":"delete_everything"}'
    )
    assert (
        "proposal" not in client.post("/api/chat", json={**body, "manage": True}).json()
    )
    assert len(ledger.ledger()["rules"]) == 1


def test_outlays_do_not_count_in_costs(client):
    from app import context, find_expenses, spending_months

    ledger.ingest(record("Firma"), save=True)
    ledger.ingest(record("Netto"), save=True)
    ledger.ingest(record("Firma", "01.02.2026"), save=True)
    commit(client, action="rule", pattern="Firma", exclude=True, scope="all")
    feb = ledger.report("2026-02")
    mar = ledger.report("2026-03")
    assert feb["total"] == 0 and mar["last"] is None
    assert mar["total"] == mar["average"] == mar["median"] == 2750
    assert "Udlæg" not in ledger.ledger()["categories"]
    assert "Udlæg" not in mar["categories"]
    assert spending_months() == {"2026-03": 2750}
    assert find_expenses("2026-03")["count"] == 1
    assert find_expenses("2026-03", category="Udlæg")["count"] == 0
    facts, _ = context("2026-03-01", "2026-03-31", "2026-02-01")
    assert "Firma" not in str(facts["merchants"])
    future = record("Firma", "01.04.2026")
    assert ledger.ingest(future)["rows"][0]["excluded"] == "Rule"
    saved = ledger.ingest(future, save=True)
    assert saved["total"] == 0 and saved["excluded"] == 1
    book = ledger.ledger()
    assert book["imports"][0]["excluded"] == 1 and book["imports"][0]["total"] == 0
    assert client.patch(
        "/api/expense/1", json={"category": "Travel", "exclude": False}
    ).is_success
    assert ledger.report("2026-03")["total"] == 5500
    assert client.patch(
        "/api/expense/1", json={"category": "Travel", "exclude": True}
    ).is_success
    assert ledger.report("2026-03")["total"] == 2750
    assert (
        client.post(
            "/api/categories/preview",
            json={"action": "category", "category": "Udlæg", "name": "Andet navn"},
        ).status_code
        == 422
    )


def test_outlay_rule_keeps_manual_exclusion(client):
    ledger.ingest(record("Kiosk"), save=True)
    client.patch("/api/expense/1", json={"category": "Other", "exclude": True})
    commit(client, action="rule", pattern="Kiosk", exclude=True, scope="all")
    commit(
        client,
        action="rule",
        rule_id=1,
        pattern="Kiosk",
        category="Travel",
        scope="all",
    )
    assert ledger.ledger()["rows"][0]["excluded"] == "Manual"
    assert ledger.report("2026-03")["total"] == 0


def test_exclude_rule_and_chat_keep_original_category(client, monkeypatch):
    from categories import draft_change
    from model_config import Connection

    monkeypatch.setattr(
        "model_config.Connection.complete",
        lambda *_: (
            '{"action":"rule","category":"Udlæg","pattern":"Netto","scope":"all"}'
        ),
    )
    ledger.ingest(record("Netto"), save=True)
    plan = draft_change(Connection("", ""), [], DEFAULTS, [])["proposal"]
    assert plan["exclude"] and not plan["category"]
    preview = commit(client, **plan)
    assert preview["rows"][0]["exclude"]
    row = ledger.ledger()["rows"][0]
    assert row["category"] == "Groceries" and row["excluded"] == "Rule"
    new = ledger.ingest(record("Netto Vest"))["rows"][0]
    assert new["category"] == "Groceries" and new["excluded"] == "Rule"
    for reserved in ("udlæg", "Udelad fra udgifter"):
        assert (
            client.post(
                "/api/categories/preview", json={"action": "category", "name": reserved}
            ).status_code
            == 422
        )
    client.patch("/api/expense/1", json={"category": "Groceries", "exclude": False})
    assert ledger.report("2026-03")["total"] == 2750


def test_outlay_migration(client, tmp_path):
    ledger.ingest(record("Netto"), save=True)
    with sqlite3.connect(tmp_path / "fjord.sqlite") as db:
        db.execute("INSERT INTO categories VALUES('Udlæg','Udlæg')")
        db.execute("UPDATE expenses SET category='Udlæg'")
        db.execute(
            "INSERT INTO match_rules(kind,pattern,category) VALUES('exact','Netto','Udlæg')"
        )
        db.execute("PRAGMA user_version=2")
    result = ledger.ledger()
    assert "Udlæg" not in result["categories"]
    assert result["rows"][0]["excluded"] == "Manual"
    assert result["rows"][0]["category"] == "Uncategorised"
    assert result["rules"][0]["exclude"]
    assert ledger.report("2026-03")["total"] == 0


def test_category_style_follows_rename_and_deletion(client):
    ledger.ingest(record("Dyrlæge"), save=True)
    style = {"icon": "PawPrint", "color": "#137e81"}
    plan = dict(action="rule", pattern="Dyr", name="Hund", scope="all", style=style)
    client.post("/api/categories/preview", json=plan).raise_for_status()
    assert ledger.ledger()["styles"] == {}
    commit(client, **plan)
    assert client.get("/api/book").json()["styles"] == {"Hund": style}
    commit(client, action="category", category="Hund", name="Kæledyr")
    assert ledger.ledger()["styles"] == {"Kæledyr": style}
    commit(client, action="delete_category", category="Kæledyr", replacement="Other")
    assert ledger.ledger()["styles"] == {}
    assert ledger.ledger()["rows"][0]["category"] == "Other"


def test_restyling_does_not_move_expenses_and_invalidates_previews(client):
    ledger.ingest(record("Netto"), save=True)
    before = ledger.ledger()
    plan = dict(action="category", category="Groceries", name="Dagligvarer")
    token = client.post("/api/categories/preview", json=plan).json()["token"]
    style = {"icon": "Coffee", "color": "#7453c8"}
    assert not commit(client, **plan, style=style)["rows"]
    assert ledger.ledger() == {**before, "styles": {"Groceries": style}}
    stale = client.post(
        "/api/categories/confirm", json={"plan": plan, "token": token}
    )
    assert stale.status_code == 409
    for invalid in [{"icon": "../coffee"}, {"color": "white"}]:
        response = client.post(
            "/api/categories/preview",
            json={**plan, "style": {**style, **invalid}},
        )
        assert response.status_code == 422


def test_create_category_during_expense_edit(client):
    for day in ("01.03.2026", "02.03.2026"):
        ledger.ingest(record("Cykelsmed", day), save=True)
    style = {"icon": "Bike", "color": "#3468d9"}
    response = client.patch(
        "/api/expense/1",
        json={
            "category": {"name": "  Min   cykel ", "style": style},
            "exclude": True,
            "remember": True,
        },
    )
    assert response.is_success
    data = ledger.ledger()
    assert data["styles"] == {"Min cykel": style}
    assert data["labels"]["Min cykel"] == "Min cykel"
    assert {row["category"] for row in data["rows"]} == {"Min cykel"}
    assert {row["id"]: row["excluded"] for row in data["rows"]} == {1: "Manual", 2: ""}
    assert ledger.ingest(record("Cykelsmed", "03.03.2026"))["rows"][0]["category"] == "Min cykel"


def test_rejected_new_category_leaves_expense_and_rules_unchanged(client):
    ledger.ingest(record("Netto"), save=True)
    before = ledger.ledger()
    for row_id, name, color, status in (
        (1, "dagligvarer", "#3468d9", 422),
        (1, "  ", "#3468d9", 422),
        (1, "Udlæg", "#3468d9", 422),
        (1, "Cykler", "invalid", 422),
        (999, "Cykler", "#3468d9", 404),
    ):
        response = client.patch(
            f"/api/expense/{row_id}",
            json={
                "category": {"name": name, "style": {"icon": "Bike", "color": color}},
                "exclude": True,
                "remember": True,
            },
        )
        assert response.status_code == status
        assert ledger.ledger() == before
