import base64
from datetime import date
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient
from mcp.server.fastmcp import FastMCP

import ledger
from app import MCP_ALLOW_IMPORTS, mcp, register_statement_tools
from automation import monthly


@pytest.fixture
def tools(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    server = FastMCP(
        "test",
        stateless_http=True,
        json_response=True,
        max_request_body_size=16_100_000,
    )
    register_statement_tools(server)
    with TestClient(
        server.streamable_http_app(), base_url="http://localhost:8000"
    ) as client:

        def call(name, arguments):
            reply = client.post(
                "/mcp",
                headers={"Accept": "application/json, text/event-stream"},
                json={
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "tools/call",
                    "params": {"name": name, "arguments": arguments},
                },
            )
            assert reply.status_code == 200
            return reply.json()["result"]

        yield call


def test_registration():
    import asyncio

    names = {tool.name for tool in asyncio.run(mcp.list_tools())}
    assert names & {"preview_statement", "import_statement"} == (
        {"preview_statement", "import_statement"} if MCP_ALLOW_IMPORTS else set()
    )


def test_csv_import(tools):
    args = {
        "filename": "bank.csv",
        "account": "A",
        "content_base64": base64.b64encode(
            "Dato;Tekst;Beløb\n01.12.2026;Shop;-100".encode()
        ).decode(),
    }
    preview = tools("preview_statement", args)["structuredContent"]
    assert preview["account"] == "A" and preview["total"] == 10000
    assert not ledger.ledger()["rows"]
    assert tools("import_statement", args)["structuredContent"]["added"] == 1
    assert tools("import_statement", args)["structuredContent"]["duplicates"] == 1
    assert len(ledger.ledger()["rows"]) == 1


@pytest.mark.parametrize(
    ("filename", "content"),
    [
        ("a.pdf", "not-base64"),
        ("a.pdf", "YQ=="),
        ("a.exe", "YQ=="),
        ("a.pdf", "A" * 16_000_004),
        ("a.pdf", "JVBERi0="),
    ],
)
def test_bad_input(tools, filename, content):
    result = tools(
        "import_statement", {"filename": filename, "content_base64": content}
    )
    assert result["isError"]
    assert not ledger.ledger()["rows"]


def test_schedule(tools, monkeypatch, tmp_path):
    day = "2026-12-15"
    monkeypatch.setattr(
        ledger,
        "norwegian",
        lambda _: ([ledger.purchase(day, "Shop", 100)], 0, "2026-11-16", day),
    )

    def call(name, args):
        return tools(name, args)["structuredContent"]

    monkeypatch.setattr(monthly, "call_tool", call)
    fetch = Mock(side_effect=[None, None, b"%PDF-12", b"%PDF-12"])
    monkeypatch.setattr(monthly, "attachment", fetch)
    for n in range(15, 22):
        monthly.run(date(2026, 12, n), tmp_path)
    assert [c.args[0].day for c in fetch.call_args_list] == [16, 17, 18]
    assert len(ledger.ledger()["imports"]) == 1
    with pytest.raises(ValueError):
        monthly.run(date(2027, 1, 16), tmp_path)
    assert not (tmp_path / "2027-01.done").exists()
    assert len(ledger.ledger()["imports"]) == 1


def test_last_attempt_and_duplicate(monkeypatch, tmp_path):
    fetch = Mock(return_value=None)
    monkeypatch.setattr(monthly, "attachment", fetch)
    with pytest.raises(RuntimeError):
        monthly.run(date(2026, 12, 20), tmp_path)
    monthly.run(date(2026, 12, 21), tmp_path)
    assert fetch.call_count == 1
    fetch.return_value = b"%PDF-test"
    report = {
        "source": "Bank Norwegian",
        "end": "2027-01-15",
        "added": 0,
        "duplicates": 1,
    }
    calls = Mock(side_effect=[report, TimeoutError, report, report])
    monkeypatch.setattr(monthly, "call_tool", calls)
    with pytest.raises(TimeoutError):
        monthly.run(date(2027, 1, 16), tmp_path)
    monthly.run(date(2027, 1, 17), tmp_path)
    monthly.run(date(2027, 1, 18), tmp_path)
    assert calls.call_count == 4 and fetch.call_count == 3


def test_openbot_search_and_cleanup(tmp_path, monkeypatch, capsysbinary):
    from automation import openbot_fetch

    monkeypatch.setenv("HOME", str(tmp_path))
    path = tmp_path / "OpenBot/Agents/agent-test/fjord-2026-12-16.pdf"
    path.parent.mkdir(parents=True)

    def request(agent, route, body=None):
        assert agent == "agent-test"
        if route == "/messages":
            assert "creditinvoice@banknorwegian.dk" in body["text"]
            assert "2026-12" in body["text"]
            return {"deliveries": [{"recipientAgentId": agent, "id": "delivery"}]}
        assert route == "/deliveries/delivery"
        path.write_bytes(b"%PDF-invoice")
        return {"status": "completed", "answer": "READY"}

    monkeypatch.setattr(openbot_fetch, "request", request)
    openbot_fetch.fetch("agent-test", "2026-12-16")
    assert capsysbinary.readouterr().out == b"%PDF-invoice"
    assert not path.exists()
