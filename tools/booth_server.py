"""Zero-dependency offline booth HTTP server for SKYLINE9.

Serves the static Vite production bundle from web/dist on localhost with zero
Wi-Fi requirement and exposes local diagnostic & leaderboard verification APIs.
"""

from __future__ import annotations

import argparse
from functools import partial
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
from typing import Any, Sequence

from tools.balance_config import default_balance_profile, load_balance_json, profile_to_dict
from tools.leaderboard_verifier import verify_leaderboard

MAX_BODY_BYTES = 1_048_576


class BoothRequestHandler(SimpleHTTPRequestHandler):
    """Serve static assets plus local booth health and verification endpoints."""

    def __init__(
        self,
        *args: Any,
        directory: str,
        balance_path: Path | None = None,
        **kwargs: Any,
    ) -> None:
        self._balance_path = balance_path
        super().__init__(*args, directory=directory, **kwargs)

    def _send_json(self, status: HTTPStatus, payload: dict[str, Any]) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(int(status))
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _load_profile(self) -> Any:
        if self._balance_path is not None and self._balance_path.exists():
            return load_balance_json(self._balance_path)
        return default_balance_profile()

    def do_GET(self) -> None:  # noqa: N802
        """Handle static file requests plus /api/health and /api/balance."""
        clean_path = self.path.split("?", 1)[0]
        if clean_path == "/api/health":
            self._send_json(
                HTTPStatus.OK,
                {
                    "status": "ok",
                    "app": "SKYLINE9",
                    "offlineReady": True,
                    "author": "Team NoA",
                },
            )
            return
        if clean_path == "/api/balance":
            profile = self._load_profile()
            self._send_json(HTTPStatus.OK, profile_to_dict(profile))
            return
        super().do_GET()

    # noinspection PyPep8Naming
    def do_POST(self) -> None:
        """Verify an exported booth leaderboard JSON payload locally."""
        clean_path = self.path.split("?", 1)[0]
        if clean_path != "/api/verify-export":
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Endpoint not found."})
            return

        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0 or length > MAX_BODY_BYTES:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid request body size."})
            return

        raw_bytes = self.rfile.read(length)
        try:
            payload = json.loads(raw_bytes.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": f"Invalid JSON: {exc}"})
            return

        records = payload.get("entries", []) if isinstance(payload, dict) else payload
        if not isinstance(records, list):
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Expected a list of entries."})
            return

        summary = verify_leaderboard(records, self._load_profile())
        self._send_json(
            HTTPStatus.OK,
            {
                "totalRecords": summary.total_records,
                "verifiedCount": len(summary.verified_entries),
                "flaggedCount": len(summary.flagged_entries),
                "flagged": [
                    {
                        "entryId": bad.entry_id,
                        "callsign": bad.callsign,
                        "reasons": list(bad.reasons),
                    }
                    for bad in summary.flagged_entries
                ],
            },
        )

    def log_message(self, msg_format: str, *args: Any) -> None:
        """Suppress noisy per-request stderr logs during automated tests."""
        del msg_format, args
        return


def create_booth_server(
    dist_dir: Path,
    host: str = "127.0.0.1",
    port: int = 8090,
    balance_path: Path | None = None,
) -> ThreadingHTTPServer:
    """Create a configured local booth HTTP server without blocking."""
    handler_factory = partial(
        BoothRequestHandler,
        directory=str(dist_dir.resolve()),
        balance_path=balance_path,
    )
    return ThreadingHTTPServer((host, port), handler_factory)


def main(argv: Sequence[str] | None = None) -> int:
    """CLI entry point to host SKYLINE9 locally on an offline booth machine."""
    parser = argparse.ArgumentParser(description="SKYLINE9 zero-Wi-Fi local booth server.")
    parser.add_argument("--dist", type=Path, default=Path("web/dist"))
    parser.add_argument("--balance", type=Path, default=Path("web/src/config/balanceConfig.json"))
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8090)
    args = parser.parse_args(argv)

    server = create_booth_server(args.dist, args.host, args.port, args.balance)
    print(f"SKYLINE9 offline booth server listening at http://{args.host}:{args.port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
