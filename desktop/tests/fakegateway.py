"""A stand-in for vx-design.com and VX Design's service (the gateway), for testing the app where the real ones can't
run (the Windows build machine has no database). It answers the same requests with the same shapes:

  website   GET /api/app/config, GET /api/app/latest, GET /files/<name>
  gateway   POST /v1/connect/start, POST /v1/connect/poll, GET /v1/me, POST /v1/call (an idle queue)

`approve_after` polls, a connect request is approved as if the subscriber clicked Connect. Setting `revoked` makes the
gateway refuse the computer's token, as when it is disconnected on the website. The real gateway and database are
tested by services/orchestrator/test/gateway.test.ts.
"""
from __future__ import annotations

import json
import secrets
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class FakeGateway:
    def __init__(self, approve_after: int = 2):
        self.approve_after = approve_after
        self.device_token = "vxd_" + secrets.token_hex(16)
        self.device_id = "11111111-2222-3333-4444-555555555555"
        self.requests: list[dict] = []     # connect requests the app made
        self.polls = 0
        self.calls: list[dict] = []        # worker calls: {"method", "args"}
        self.revoked = False
        self.release: dict | None = None
        self.files: dict[str, bytes] = {}
        self._lock = threading.Lock()
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_a):
                pass

            def _send(self, status: int, body, ctype: str = "application/json") -> None:
                data = body if isinstance(body, bytes) else json.dumps(body).encode()
                self.send_response(status)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def _body(self) -> dict:
                n = int(self.headers.get("Content-Length") or 0)
                return json.loads(self.rfile.read(n) or b"{}") if n else {}

            def _authorized(self) -> bool:
                ok = self.headers.get("Authorization") == f"Bearer {fake.device_token}" and not fake.revoked
                if not ok:
                    self._send(401, {"error": "this computer is not connected (or was disconnected)"})
                return ok

            def do_GET(self):  # noqa: N802
                if self.path == "/api/app/config":
                    return self._send(200, {"gateway_url": fake.url, "connect_url": fake.url + "/connect",
                                            "download_url": fake.url + "/download"})
                if self.path == "/api/app/latest":
                    return self._send(200, fake.release) if fake.release else self._send(404, {"error": "none"})
                if self.path.startswith("/files/") and self.path[7:] in fake.files:
                    return self._send(200, fake.files[self.path[7:]], "application/octet-stream")
                if self.path == "/v1/me":
                    if self._authorized():
                        self._send(200, {"device_id": fake.device_id, "name": "Test computer"})
                    return None
                return self._send(404, {"error": "not found"})

            def do_POST(self):  # noqa: N802
                b = self._body()
                if self.path == "/v1/connect/start":
                    with fake._lock:
                        fake.requests.append(b)
                    return self._send(201, {"device_code": "dc_" + secrets.token_hex(8), "user_code": "ABCD-EFGH",
                                            "expires_at": "2099-01-01T00:00:00Z", "interval": 2})
                if self.path == "/v1/connect/poll":
                    with fake._lock:
                        fake.polls += 1
                        n = fake.polls
                    if n < fake.approve_after:
                        return self._send(200, {"status": "pending"})
                    fake.revoked = False
                    return self._send(200, {"status": "approved", "device_id": fake.device_id,
                                            "device_name": "Test computer", "device_token": fake.device_token})
                if self.path == "/v1/call":
                    if not self._authorized():
                        return None
                    with fake._lock:
                        fake.calls.append(b)
                    result = {"reapStale": 0, "claimFair": None, "unreportedRuns": []}.get(b.get("method"), None)
                    return self._send(200, {"result": result})
                return self._send(404, {"error": "not found"})

        self._server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self._server.server_address[1]}"
        threading.Thread(target=self._server.serve_forever, daemon=True).start()

    def checkins(self) -> list[dict]:
        with self._lock:
            return [c for c in self.calls if c.get("method") == "checkin"]

    def close(self) -> None:
        self._server.shutdown()
        self._server.server_close()
