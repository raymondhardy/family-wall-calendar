#!/usr/bin/env python3
"""Tiny local service so the Home Assistant dashboard can close the kiosk with a PIN.

Listens on 127.0.0.1 only, so only the browser running on this machine can reach it.
PIN lives in ~/.config/wallcalendar/pin. 5 wrong tries locks it out for 5 minutes.
"""
import hmac
import http.server
import json
import os
import subprocess
import time
from urllib.parse import urlparse

PIN_FILE = os.path.expanduser("~/.config/wallcalendar/pin")
KIOSK = os.path.expanduser("~/.local/bin/wallcalendar-kiosk.sh")
# Only the dashboard itself may call this service. HA_URL comes from
# ~/.config/wallcalendar/config.env (loaded by kiosk-control.service).
_ha = urlparse(os.environ["HA_URL"])
ALLOWED = {f"{_ha.scheme}://{_ha.netloc}"}
fails = []


class Handler(http.server.BaseHTTPRequestHandler):
    def _cors(self):
        origin = self.headers.get("Origin", "")
        if origin in ALLOWED:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Private-Network", "true")

    def _reply(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self._cors()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        if self.path == "/status":
            return self._reply(200, {"kiosk": True})
        self._reply(404, {})

    def _open_window(self):
        # Open a site that can't be embedded in a separate, normal (floating) browser
        # window with its own back/close buttons, on top of the kiosk.
        length = int(self.headers.get("Content-Length") or 0)
        try:
            url = str(json.loads(self.rfile.read(length) or b"{}").get("url", ""))
        except (ValueError, AttributeError):
            url = ""
        parsed = urlparse(url)
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            return self._reply(400, {"error": "url"})
        subprocess.Popen(["epiphany-browser", "--new-window", url],
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        return self._reply(200, {"ok": True})

    def do_POST(self):
        if self.headers.get("Origin", "") not in ALLOWED:
            return self._reply(403, {"error": "origin"})
        if self.path == "/open":
            return self._open_window()
        if self.path != "/exit":
            return self._reply(404, {})
        now = time.time()
        fails[:] = [t for t in fails if now - t < 300]
        if len(fails) >= 5:
            return self._reply(429, {"error": "locked"})
        length = int(self.headers.get("Content-Length") or 0)
        try:
            pin = str(json.loads(self.rfile.read(length) or b"{}").get("pin", ""))
        except (ValueError, AttributeError):
            pin = ""
        try:
            with open(PIN_FILE) as f:
                real = f.read().strip()
        except OSError:
            real = ""
        if not real or not hmac.compare_digest(pin, real):
            fails.append(now)
            return self._reply(401, {"error": "pin"})
        self._reply(200, {"ok": True})
        subprocess.Popen([KIOSK, "stop"])

    def log_message(self, *args):
        pass


http.server.HTTPServer(("127.0.0.1", 8765), Handler).serve_forever()
