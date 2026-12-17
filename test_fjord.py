from typing import ClassVar

import httpx
import pytest
from fastapi.testclient import TestClient

import ledger
from app import app, context, render_reply


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


@pytest.fixture(autouse=True)
def temp_db(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.setenv("SECRET_DIR", str(tmp_path))
    for name in ("LLM_BASE_URL", "LLM_MODEL", "LLM_KEY", "LLM_CA", "LLM_ALLOWED_URLS"):
        monkeypatch.delenv(name, raising=False)


def csv(*rows):
    return ("Dato;Tekst;Beløb;Status\r\n" + "\r\n".join(rows)).encode("cp1252")


def test_bank_csv():
    raw = csv(
        "04.01.2026;Eksempel Kommune;-5.100,20;Udført",
        "03.01.2026;From family;100,00;Udført",
        "03.01.2026;Netto;-1,20;Reserveret",
        "03.01.2026;Bank Norwegian - Noba Ba;-45.000,00;Udført",
        "04.01.2026;Overført til: 1234567890;-300,00;Udført",
    )
    preview = ledger.ingest(raw)
    assert not ledger.ledger()["rows"]
    assert (preview["total"], preview["excluded"], preview["skipped"]) == (510020, 2, 2)
    assert preview["rows"][0]["category"] == "Municipal fees"
    assert "1234567890" not in str(preview)
    ledger.ingest(raw, save=True)
    assert ledger.report("2026-01")["total"] == 510020


def test_overlap_multiplicity_and_accounts():
    one = "01.01.2026;Netto;-1,10;Udført"
    two = "02.01.2026;Netto;-1,10;Udført"
    assert ledger.ingest(csv(one, one), "A", True)["added"] == 2
    assert ledger.ingest(csv(one, one), "A", True)["added"] == 0
    assert ledger.ingest(csv(one, one, two), "a", True)["added"] == 1
    assert ledger.ingest(csv(one), "B", True)["added"] == 1
    assert ledger.report("2026-01")["total"] == 440


def test_year_comparisons():
    ledger.ingest(
        csv(
            "31.12.2025;Shop;-100;Udført",
            "01.01.2026;Shop;-2;Udført",
            "01.03.2026;Netto;-6;Udført",
            "01.04.2026;Netto;-10;Udført",
            "01.06.2026;Shop;-22;Udført",
        ),
        save=True,
    )
    jan = ledger.report("2026-01")
    assert jan["last"] == 10000
    assert jan["average"] == 1000
    assert jan["median"] == 800
    assert jan["categories"]["Groceries"]["median"] == 300
    assert ledger.report("2026-03")["last"] is None


def test_comparison_skips_gap_in_report_files_and_chat(client):
    for day, cost in [("01.03.2025", 10), ("01.07.2025", 50), ("31.03.2026", 30)]:
        ledger.ingest(csv(f"{day};Netto;-{cost};Udført"), save=True)
    dates = {
        "start": "2026-03-01",
        "end": "2026-03-31",
        "previous_start": "2025-03-01",
        "previous_end": "2025-03-31",
    }
    report = client.get("/api/book", params=dates).json()["report"]
    assert (report["total"], report["last"]) == (3000, 1000)
    assert report["categories"]["Groceries"]["last"] == 1000
    assert {item["start"] for item in report["coverage"]} == {
        "2025-03-01",
        "2026-03-31",
    }
    facts, _ = context(**dates)
    assert facts["previous"] == ["2025-03-01", "2025-03-31"]
    assert {row[0]: row[3] for row in facts["merchants"]} == {
        "selected": 1,
        "previous": 1,
    }
    for invalid in ("2025-02-28", "2025-02-29", "2026-03-31", ""):
        response = client.get("/api/book", params={**dates, "previous_end": invalid})
        assert response.status_code == 422


def test_overlapping_comparisons_include_shared_purchases_in_both_ranges():
    ledger.ingest(
        csv(
            "30.11.2025;Prior;-10;Udført",
            "01.12.2025;Shared;-20;Udført",
            "31.10.2026;Shared;-30;Udført",
            "01.11.2026;Selected;-40;Udført",
            "01.06.2026;Bank Norwegian;-600;Udført",
        ),
        save=True,
    )
    dates = {
        "start": "2025-12-01",
        "end": "2026-11-30",
        "previous_start": "2025-11-01",
        "previous_end": "2026-10-31",
    }
    report = ledger.period_report(**dates)
    assert (report["count"], report["total"], report["last"]) == (3, 9000, 6000)
    facts, _ = context(**dates)
    assert {(row[0], row[2], row[3]) for row in facts["merchants"]} == {
        ("selected", "Shared", 2),
        ("previous", "Shared", 2),
        ("selected", "Selected", 1),
        ("previous", "Prior", 1),
    }


def test_chat_uses_selected_year_over_year_comparison(client, monkeypatch):
    settings = {"base_url": "https://model.example/v1", "model": "test"}
    monkeypatch.setenv("LLM_BASE_URL", settings["base_url"])
    monkeypatch.setenv("LLM_MODEL", settings["model"])
    ledger.ingest(
        csv(
            "01.03.2025;Netto;-10;Udført",
            "01.02.2026;Netto;-50;Udført",
            "01.03.2026;Netto;-30;Udført",
        ),
        save=True,
    )
    monkeypatch.setattr(
        "model_config.Connection.complete",
        lambda connection, messages: "I brugte [F2] i [PREVIOUS].",
    )
    response = client.post(
        "/api/chat",
        json={
            **settings,
            "start": "2026-03-01",
            "end": "2026-03-31",
            "previous_start": "2025-03-01",
            "previous_end": "2025-03-31",
            "messages": [{"role": "user", "content": "Hvad brugte vi sidste år?"}],
        },
    )
    assert (
        response.json()["answer"]
        == "I brugte 10,00 kr. i 1. marts 2025 – 31. marts 2025."
    )


def test_invoice_reconciliation(monkeypatch):
    class Page:
        def extract_text(self):
            return """Bank Norwegian
Periode 16.11.26 - 15.12.26
Sum af transaktioner i denne periode DKK 90,00
01.12.2026 Indbetaling - -5.000,00
15.11.2026 Store 123456******0000 12,00 EUR 7,5 100,00
03.12.2026 Store 123456******0000 10,00 DKK -10,00"""

    class MockFile:
        pages: ClassVar = [Page()]

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

    monkeypatch.setattr(ledger.pdfplumber, "open", lambda _: MockFile())
    invoice = ledger.ingest(b"%PDF-")
    assert (
        invoice["total"] == 9000 and invoice["refunds"] == 1 and invoice["skipped"] == 1
    )
    assert invoice["rows"][0]["merchant"] == "Store"
    MockFile.pages.append(Page())
    with pytest.raises(ValueError, match="stemmer ikke"):
        ledger.ingest(b"%PDF-", save=True)


def test_access_and_edits(client):
    c = client
    assert c.get("/api/book").status_code == 200
    assert not c.cookies
    assert (
        c.post("/api/import", headers={"Origin": "http://other.example"}).status_code
        == 403
    )
    for day in ("01", "02"):
        raw = csv(day + ".03.2026;Test;-100;Udført")
        assert (
            c.post(
                "/api/import", data={"save": "true"}, files={"file": ("a.csv", raw)}
            ).status_code
            == 200
        )
        if day == "01":
            assert (
                c.patch(
                    "/api/expense/1",
                    json={"category": "Travel", "remember": True, "exclude": True},
                ).status_code
                == 200
            )
    data = c.get("/api/book").json()
    assert data["rows"][0]["category"] == "Travel"
    assert data["reports"]["2026-03"]["total"] == 10000
    assert c.delete("/api/import/2").status_code == 200
    assert len(c.get("/api/book").json()["rows"]) == 1


def test_currency_references():
    amounts = {"F1": 460400, "F3": 46040}
    assert (
        render_reply("10% of [F1] is [F3].", amounts)
        == "10% of 4.604,00 kr. is 460,40 kr."
    )
    for unsafe in ("4.604.000 kr", "DKK 4604", "[F2]", "123,456", "This was F1"):
        assert render_reply(unsafe, amounts) is None


@pytest.mark.parametrize(
    ("current", "previous", "expected"),
    [
        (True, True, ("1.200,00 kr.", "2.000,00 kr.", "800,00 kr. mindre")),
        (True, False, ("1.200,00 kr.", "Ingen importerede posteringer i forrige periode")),
        (False, True, ("Ingen importerede posteringer i den valgte periode", "2.000,00 kr.")),
        (False, False, ("Ingen importerede posteringer i nogen af perioderne",)),
    ],
)
def test_chat_period_comparison_with_invalid_model_amount(
    client, monkeypatch, current, previous, expected
):
    settings = {"base_url": "https://model.example/v1", "model": "automation-moe"}
    monkeypatch.setenv("LLM_BASE_URL", settings["base_url"])
    monkeypatch.setenv("LLM_MODEL", settings["model"])
    if current:
        ledger.ingest(csv("01.12.2026;Netto;-1.200,00;Udført"), save=True)
    if previous:
        ledger.ingest(csv("01.11.2026;Netto;-2.000,00;Udført"), save=True)

    calls = []

    def complete(connection, messages):
        calls.append(connection.model)
        return "I brugte [F1]. Forskellen var 9999."

    monkeypatch.setattr("model_config.Connection.complete", complete)
    response = client.post(
        "/api/chat",
        json={
            **settings,
            "start": "2026-12-01",
            "end": "2026-12-31",
            "previous_start": "2026-11-01",
            "messages": [
                {"role": "user", "content": "Hvad har ændret sig siden forrige periode?"}
            ] * (2 if current and previous else 1),
        },
    )
    assert response.status_code == 200
    answer = response.json()["answer"]
    assert all(text in answer for text in expected)
    assert "9999" not in answer
    assert calls == ["automation-moe"]


def test_batch_preview_and_commit(client, monkeypatch):
    c = client

    def invoice(data):
        day = "2026-" + data[5:].decode() + "-01"
        return [ledger.purchase(day, "Shop", 100)], 0, day, day

    monkeypatch.setattr(ledger, "norwegian", invoice)
    invoices = [("file", (f"{i}.pdf", f"%PDF-{i:02}".encode())) for i in range(1, 13)]
    valid = invoices + invoices[:1]
    invalid = valid + [("file", ("bad.pdf", b"bad"))]
    preview = c.post("/api/import", files=invalid).json()
    assert preview["files"][-1]["error"]
    assert preview["added"] == 12 and preview["duplicates"] == 1
    assert c.post("/api/import", files=invalid, data={"save": True}).status_code == 400
    assert not ledger.ledger()["rows"]
    assert (
        c.post("/api/import", files=valid + [("file", ("x.csv", b""))]).status_code
        == 400
    )
    assert c.post("/api/import", files=valid * 2).status_code == 413
    saved = c.post("/api/import", files=valid, data={"save": True}).json()
    assert saved["total"] == preview["total"] == 1200
    assert len(ledger.ledger()["imports"]) == 12
    assert c.post("/api/import", files=valid).json()["duplicates"] == 13


def test_batch_rollback():
    items = [
        ledger.parse_statement(csv(f"0{i}.02.2026;Shop;-100;Udført")) for i in [1, 2]
    ]
    items[1][3][0]["cents"] = 2**65
    with pytest.raises(OverflowError):
        ledger.ingest_statements(items, True)
    assert not ledger.ledger()["imports"]


def test_custom_period():
    ledger.ingest(
        csv(
            "26.12.2025;Older;-50;Udført",
            "29.12.2025;Prior;-4;Udført",
            "31.12.2025;Shop;-5;Udført",
            "01.01.2026;Netto;-7;Udført",
            "02.01.2026;Other;-8;Udført",
            "02.01.2026;Bank Norwegian;-600;Udført",
        ),
        save=True,
    )
    dates = ("2025-12-31", "2026-01-01", "2025-12-29")
    summary = ledger.period_report(*dates)
    assert (summary["total"], summary["count"], summary["last"]) == (1200, 2, 400)
    assert summary["median"] == 1500
    assert len(summary["coverage"]) == 1
    facts, amounts = context(*dates)
    assert amounts["F1"] == 1200
    assert {row[2] for row in facts["merchants"]} == {"Shop", "Netto", "Prior"}
    with pytest.raises(ValueError):
        ledger.period_report("2026-04-31", "2026-05-01", "2026-04-01")


def test_config_key_scope_and_reset(client, monkeypatch, tmp_path):
    c = client
    defaults = {"base_url": "https://model.example/v1", "model": "test"}
    monkeypatch.setenv("LLM_BASE_URL", defaults["base_url"])
    monkeypatch.setenv("LLM_MODEL", "test")
    monkeypatch.setenv("LLM_KEY", "provisioned")
    calls = []

    def mock(self, url, json, headers):
        calls.append((url, headers.get("Authorization"), json["messages"]))
        return httpx.Response(
            200,
            request=httpx.Request("POST", url),
            json={"choices": [{"message": {"content": "OK"}}]},
        )

    monkeypatch.setattr(httpx.Client, "post", mock)

    def probe(settings):
        # TestClient inherits httpx.Client, so use request() directly.
        assert c.request("POST", "/api/llm/test", json=settings).is_success
        assert calls[-1][2] == [{"role": "user", "content": "Svar kun med OK."}]
        return calls[-1][1]

    assert probe(defaults) == "Bearer provisioned"
    assert not (tmp_path / "llm.json").exists()
    assert c.put("/api/llm", json=defaults).is_success
    assert "provisioned" not in (tmp_path / "llm.json").read_text()
    saved = c.put("/api/llm", json=dict(defaults, api_key="example-only"))
    assert saved.json()["has_key"] and "example-only" not in saved.text
    assert (tmp_path / "llm.json").stat().st_mode & 0o777 == 0o600
    assert "example-only" not in c.get("/api/book").text
    assert probe(defaults) == "Bearer example-only"
    other = dict(defaults, base_url="https://other.example/v1")
    assert probe(other) is None
    assert probe(dict(defaults, remove_key=True)) is None
    assert not c.put("/api/llm", json=other).json()["has_key"]
    assert c.delete("/api/llm").json()["has_key"]
    assert probe(defaults) == "Bearer provisioned"


def test_config_validation(client, monkeypatch):
    c = client
    assert not c.get("/api/llm").json()["configured"]
    for url in (
        "file:///etc",
        "https://user:pass@example.org",
        "http://example.org?secret=1",
        "",
    ):
        assert (
            c.put("/api/llm", json={"base_url": url, "model": "test"}).status_code
            == 422
        )
    invalid = c.put("/api/llm", json={"api_key": "example-only" * 500})
    assert invalid.status_code == 422 and "example-only" not in invalid.text
    monkeypatch.setenv("LLM_ALLOWED_URLS", "https://model.example/v1")
    assert (
        c.put(
            "/api/llm", json={"base_url": "https://other.example", "model": "test"}
        ).status_code
        == 403
    )


def test_historical_comparison_is_consistent_in_the_book_and_chat(client):
    ledger.ingest(
        csv(
            "01.09.2026;Netto;-100;Udført",
            "01.10.2026;Netto;-100;Udført",
            "01.11.2026;Netto;-100;Udført",
            "17.12.2026;Netto;-150;Udført",
        ),
        save=True,
    )
    dates = {
        "start": "2026-12-01",
        "end": "2026-12-17",
        "previous_start": "2026-11-01",
        "previous_end": "2026-11-17",
        "baseline": "months",
    }
    report = client.get("/api/book", params=dates).json()["report"]
    assert report["baseline"]["total"] == 10000
    assert report["baseline"]["categories"]["Groceries"] == 10000
    facts, _ = context(**dates)
    assert facts["expenses"]["typical"].endswith("100.00 DKK")
    assert facts["categories"]["Groceries"]["change_from_typical"].endswith("50.00 DKK")
    dates["end"] = "2026-12-18"
    facts, _ = context(**dates)
    assert "change_from_typical" not in facts["expenses"]
    assert (
        client.get("/api/book", params={**dates, "baseline": "bad"}).status_code == 422
    )


def test_filter_categories_in_reports_baselines_and_chat_without_changing_rows(client):
    ledger.ingest(
        csv(
            "01.09.2026;Netto;-100;Udført",
            "01.10.2026;Netto;-100;Udført",
            "01.11.2026;Netto;-100;Udført",
            "02.11.2026;DSB;-10000;Udført",
            "02.12.2026;Netto;-150;Udført",
            "04.12.2026;Restaurant;-50;Udført",
            "17.12.2026;DSB;-20;Udført",
        ),
        save=True,
    )
    dates = {
        "start": "2026-12-01",
        "end": "2026-12-17",
        "previous_start": "2026-11-01",
        "previous_end": "2026-11-17",
        "baseline": "months",
    }

    def get(*keys):
        return client.get("/api/book", params={**dates, "category": keys}).json()

    full = get()
    groceries = get("Groceries")
    assert groceries["rows"] == full["rows"]
    assert full["report"]["total"] == 22000
    report = groceries["report"]
    assert (report["total"], report["count"], report["last"]) == (15000, 1, 10000)
    assert report["baseline"]["total"] == 10000
    assert report["baseline"]["series"] == [10000] * 17
    assert set(report["categories"]) == {"Groceries"}
    both = get("Groceries", "Dining & takeaway")["report"]
    assert (both["total"], both["last"], both["count"]) == (20000, 10000, 2)
    assert both["baseline"]["total"] == 10000
    dining = get("Dining & takeaway")["report"]
    assert dining["last"] == dining["baseline"]["total"] == 0
    assert dining["monthly_totals"]["2026-11"] == 0
    assert dining["average"] == 1250
    assert get() == full
    facts, _ = context(**dates, category_filter={"Groceries"})
    assert facts["expenses"]["total"].endswith("150.00 DKK")
    assert facts["expenses"]["typical"].endswith("100.00 DKK")
    assert {row[2] for row in facts["merchants"]} == {"Netto"}
