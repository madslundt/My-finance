"""Serve a private Fjord Unix socket at its registered localhost HTTPS origin.

Run on the authorizing computer while connecting or renewing a bank. SSH uses
the existing host configuration. The TLS key never leaves this computer.
"""

import argparse
import asyncio
import os
import tempfile
from pathlib import Path

import httpx
import uvicorn
from starlette.requests import Request
from starlette.responses import Response

HOST = "localhost:18443"
ORIGIN = "https://" + HOST
UPSTREAM = "http://" + HOST  # HTTP over the SSH-protected Unix socket.
HOP_HEADERS = {
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
    "content-length",
}


def bridge(client):
    async def proxy(scope, receive, send):
        request = Request(scope, receive)
        if (
            request.headers.get("host") != HOST
            or request.headers.get("origin", ORIGIN) != ORIGIN
        ):
            return await Response(status_code=403)(scope, receive, send)
        # Reconstruct the request using the fixed origin. Do not forward
        # browser-supplied proxy headers or let a URL select another host.
        headers = {
            k: v
            for k, v in request.headers.items()
            if k in {"cookie", "content-type", "accept", "origin", "user-agent"}
        }
        headers.update({"x-forwarded-proto": "https", "accept-encoding": "identity"})
        url = httpx.URL(UPSTREAM).copy_with(
            path=scope["path"], query=scope["query_string"]
        )
        try:
            upstream = await client.request(
                request.method, url, headers=headers, content=await request.body()
            )
        except httpx.HTTPError:
            return await Response("Fjord er ikke tilgængelig.", status_code=502)(
                scope, receive, send
            )
        response = Response(upstream.content, status_code=upstream.status_code)
        for key, value in upstream.headers.multi_items():
            if key not in HOP_HEADERS and key != "content-encoding":
                response.headers.append(key, value)
        await response(scope, receive, send)

    return proxy


async def serve(host, remote, cert_dir):
    with tempfile.TemporaryDirectory(prefix="fjord-", dir="/tmp") as directory:
        sock = Path(directory) / "fjord.sock"
        ssh = await asyncio.create_subprocess_exec(
            "ssh",
            "-NT",
            "-o",
            "BatchMode=yes",
            "-o",
            "ExitOnForwardFailure=yes",
            "-o",
            "ServerAliveInterval=30",
            "-o",
            "ServerAliveCountMax=3",
            "-L",
            f"{sock}:{remote}",
            "--",
            host,
        )
        try:
            for _ in range(150):
                if sock.exists():
                    break
                if ssh.returncode is not None:
                    raise SystemExit("SSH could not start.")
                await asyncio.sleep(0.1)
            async with httpx.AsyncClient(
                transport=httpx.AsyncHTTPTransport(uds=str(sock)),
                trust_env=False,
                timeout=300,
            ) as client:
                check = await client.get(UPSTREAM + "/api/health", timeout=8)
                check.raise_for_status()
                if check.json() != {"ok": True}:
                    raise SystemExit("Unexpected health response.")
                config = uvicorn.Config(
                    bridge(client),
                    host="127.0.0.1",
                    port=18443,
                    lifespan="off",
                    access_log=False,
                    proxy_headers=False,
                    ws="none",
                    ssl_certfile=str(cert_dir / "localhost.crt"),
                    ssl_keyfile=str(cert_dir / "localhost.key"),
                )
                server = uvicorn.Server(config)

                async def monitor():
                    while ssh.returncode is None:
                        await asyncio.sleep(2)
                    server.should_exit = True

                watcher = asyncio.create_task(monitor())
                try:
                    await server.serve()
                finally:
                    watcher.cancel()
        finally:
            if ssh.returncode is None:
                ssh.terminate()
            await ssh.wait()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ssh_host")
    parser.add_argument("remote_socket", type=Path)
    parser.add_argument(
        "--cert-dir", type=Path, default=Path.home() / ".config/fjord/enable-banking"
    )
    args = parser.parse_args()
    if not args.remote_socket.is_absolute():
        parser.error("Use an absolute path for the remote socket.")
    os.umask(0o077)
    try:
        asyncio.run(serve(args.ssh_host, args.remote_socket, args.cert_dir))
    except KeyboardInterrupt:
        pass
