#!/usr/bin/env python3
"""Lets the live NEXORA site use the Ollama running on this computer, safely.

Ollama has no password of its own, so it must never be put on the internet directly. This small gateway
listens on 127.0.0.1:11435, accepts only requests that carry `Authorization: Bearer <OLLAMA_API_KEY>`,
allows only the two Ollama endpoints NEXORA uses (/api/chat and /api/tags), and forwards them to Ollama
on 127.0.0.1:11434. A tunnel (Cloudflare Tunnel) then gives it an https address for Netlify.

    set NEXORA_OLLAMA_KEY=<a long random secret, the same value as OLLAMA_API_KEY in Netlify>   (Windows)
    export NEXORA_OLLAMA_KEY=...                                                                (Mac/Linux)
    python ollama_gateway.py
    cloudflared tunnel --url http://127.0.0.1:11435

Standard library only. See docs/LOCAL-DATA.md.
"""
from __future__ import annotations

import hmac
import os
import sys
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

KEY = os.environ.get("NEXORA_OLLAMA_KEY", "")
UPSTREAM = os.environ.get("OLLAMA_UPSTREAM", "http://127.0.0.1:11434").rstrip("/")
PORT = int(os.environ.get("NEXORA_GATEWAY_PORT", "11435"))
ALLOWED = {("POST", "/api/chat"), ("GET", "/api/tags")}
MAX_BODY = 2 * 1024 * 1024


class Gateway(BaseHTTPRequestHandler):
    server_version = "nexora-ollama-gateway"

    def _deny(self, code: int, msg: str) -> None:
        body = ('{"error":"%s"}' % msg).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _handle(self, method: str) -> None:
        path = self.path.split("?", 1)[0]
        if (method, path) not in ALLOWED:
            return self._deny(404, "not found")
        auth = self.headers.get("Authorization", "")
        if not auth.startswith("Bearer ") or not hmac.compare_digest(auth[7:].encode(), KEY.encode()):
            return self._deny(401, "unauthorized")
        length = int(self.headers.get("Content-Length") or 0)
        if length > MAX_BODY:
            return self._deny(413, "request too large")
        data = self.rfile.read(length) if length else None
        req = urllib.request.Request(UPSTREAM + path, data=data, method=method, headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=300) as res:
                body = res.read()
                self.send_response(res.status)
                self.send_header("Content-Type", res.headers.get("Content-Type", "application/json"))
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
        except urllib.error.HTTPError as e:
            self._deny(e.code, "ollama error")
        except Exception:
            self._deny(502, "ollama is not running on this computer")

    def do_GET(self) -> None:  # noqa: N802
        self._handle("GET")

    def do_POST(self) -> None:  # noqa: N802
        self._handle("POST")

    def log_message(self, fmt: str, *args) -> None:  # one line per request, no bodies
        sys.stderr.write("%s %s\n" % (self.log_date_time_string(), fmt % args))


if __name__ == "__main__":
    if len(KEY) < 32:
        sys.exit("Set NEXORA_OLLAMA_KEY to a random secret of at least 32 characters (the same value as OLLAMA_API_KEY in Netlify).")
    print(f"NEXORA Ollama gateway on http://127.0.0.1:{PORT} -> {UPSTREAM} (only /api/chat and /api/tags, key required)")
    ThreadingHTTPServer(("127.0.0.1", PORT), Gateway).serve_forever()
