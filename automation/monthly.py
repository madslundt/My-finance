"""One scheduled attempt to import this month's Bank Norwegian PDF into Fjord."""

import base64
import fcntl
import json
import os
import subprocess
import sys
from datetime import datetime
from pathlib import Path
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo


def attachment(day):
    command = [
        "docker",
        "exec",
        "-i",
        os.environ["OPENBOT_CONTAINER"],
        "python3",
        "-",
        os.environ["OPENBOT_AGENT"],
        day.isoformat(),
    ]
    with Path(__file__).with_name("openbot_fetch.py").open("rb") as helper:
        result = subprocess.run(
            command, check=False, stdin=helper, stdout=subprocess.PIPE, timeout=1320
        )
    if result.returncode == 2:
        return None
    result.check_returncode()
    return result.stdout


def call_tool(name, arguments):
    # Fjord uses stateless MCP with JSON responses.
    req = Request(
        os.environ["FJORD_MCP_URL"],
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        },
        data=json.dumps(
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {"name": name, "arguments": arguments},
            }
        ).encode(),
    )
    with urlopen(req, timeout=90) as reply:
        result = json.load(reply).get("result", {})
    if result.get("isError") or "structuredContent" not in result:
        raise RuntimeError(f"Fjord rejected {name}")
    return result["structuredContent"]


def run(day, state):
    if not 16 <= day.day <= 20:
        return
    month = day.strftime("%Y-%m")
    done = state / f"{month}.done"
    if done.exists():
        print(f"{month} already imported")
        return
    pdf = attachment(day)
    if pdf is None:
        if day.day == 20:
            raise RuntimeError("No matching invoice by the 20th")
        print("No invoice yet, retry tomorrow")
        return
    if not pdf.startswith(b"%PDF-") or len(pdf) > 12_000_000:
        raise ValueError("Invalid attachment")
    args = {"filename": "invoice.pdf", "content_base64": base64.b64encode(pdf).decode()}
    for name in ("preview_statement", "import_statement"):
        report = call_tool(name, args)
        if (
            report["source"] != "Bank Norwegian"
            or report["end"][:7] != month
            or report["end"] > day.isoformat()
            or report["added"] + report["duplicates"] < 1
        ):
            raise ValueError("Unexpected statement period, source or row count")
    done.touch(mode=0o600)
    print(f"{month} imported" if report["added"] else f"{month} already in Fjord")


if __name__ == "__main__":
    state = Path.home() / ".local/state/fjord"
    state.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (state / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            run(datetime.now(ZoneInfo("Europe/Copenhagen")).date(), state)
        except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as exc:
            sys.exit(f"Monthly import failed ({type(exc).__name__})")
