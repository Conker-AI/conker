"""A stand-in Conker server for trying the native shell: `python serve.py [PORT] [--self-drive]`.

Plain http on this machine only, so it works only with a shell built with the `test-double`
feature (see ../README.md). It answers the two files the shell checks and one page that pokes
at what a server page must not be able to do, and at what it should. The page reports what
happened back here, so the log shows it. With --self-drive the first page also opens a second
one in a "new window" by itself, for a run where nobody can click.
"""

from __future__ import annotations

import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PAGE = """<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<title>Conker test double</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; margin: 0; padding: max(1.5rem, env(safe-area-inset-top)) 1.5rem; }
  a, button, input { display: block; min-height: 2.75rem; margin: 0.5rem 0; font: inherit; }
  output { display: block; overflow-wrap: anywhere; }
</style>
<h1>Test double</h1>
<p>Loaded from <output id="origin"></output></p>
<p>App command from this page: <output id="ipc">waiting</output></p>
<a id="inside" href="/inside">A page on this server</a>
<a id="outside" href="https://example.com/">A link to another site</a>
<input id="file" type="file" aria-label="Choose a file">
<a id="download" href="/download" download="hello.txt">Download a file</a>
<button id="mic" type="button">Ask for the microphone</button>
<output id="result"></output>
<script>
  const SELF_DRIVE = __SELF_DRIVE__
  const $ = id => document.getElementById(id)
  $('origin').textContent = location.origin + location.pathname
  const internals = window.__TAURI_INTERNALS__
  const report = text => {
    $('ipc').textContent = text
    fetch('/report?ipc=' + encodeURIComponent(text.slice(0, 40)))
  }
  if (!internals) report('no bridge on this page')
  else internals.invoke('saved_server').then(value => report('ALLOWED (bad): ' + value), error => report('refused: ' + error))
  if (SELF_DRIVE && location.pathname === '/') setTimeout(() => window.open('/inside'), 500)
  $('file').onchange = event => { $('result').textContent = 'file: ' + (event.target.files[0] || {}).name }
  $('mic').onclick = () => navigator.mediaDevices.getUserMedia({ audio: true }).then(
    stream => { stream.getTracks().forEach(track => track.stop()); $('result').textContent = 'microphone: allowed' },
    error => { $('result').textContent = 'microphone: ' + error.name })
</script>
"""

ROUTES = {
    "/": ("text/html; charset=utf-8", PAGE),
    "/inside": ("text/html; charset=utf-8", PAGE),
    "/health": ("application/json", '{"service": "gateway", "status": "ok"}'),
    "/manifest.webmanifest": ("application/manifest+json", '{"name": "Conker", "start_url": "/"}'),
    "/download": ("text/plain; charset=utf-8", "hello from the test double\n"),
    "/report": ("text/plain; charset=utf-8", "ok\n"),
}


class Double(ThreadingHTTPServer):
    self_drive = False


class Handler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        route = ROUTES.get(self.path.split("?")[0])
        if route is None:
            self.send_error(404)
            return
        self_drive = isinstance(self.server, Double) and self.server.self_drive
        body = route[1].replace("__SELF_DRIVE__", "true" if self_drive else "false").encode()
        self.send_response(200)
        self.send_header("Content-Type", route[0])
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)


def main(argv: list[str]) -> int:
    ports = [arg for arg in argv if arg.isdigit()]
    port = int(ports[0]) if ports else 8765
    print(
        f"Test double on http://127.0.0.1:{port} (emulator: http://10.0.2.2:{port}). Ctrl+C stops it."
    )
    server = Double(("127.0.0.1", port), Handler)
    server.self_drive = "--self-drive" in argv
    server.serve_forever()
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
