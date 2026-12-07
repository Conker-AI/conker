"""A stand-in Conker server for trying the native shell.

    python serve.py [PORT] [--self-drive] [--stall] [--slow SECONDS] [--app SECONDS]

Plain http on this machine only, so it works only with a shell built with the `test-double`
feature (see ../README.md). It answers the two files the shell checks and one page that pokes
at what a server page must not be able to do, and at what it should. The page reports what
happened back here, so the log shows it.

Two links on the page point at this same server under host names a web view accepts and the
app cannot read as addresses. The shell must not show them: a line `/report?escaped=... loaded`
in the log means the window left the server. A button frames a page from another origin that
asks for the microphone; it must be refused (`/report?framed=... refused`).

Links that ask for a new window must follow the same rule as plain ones: this server's own page
loads in the app ("Loaded from" then ends in `?new-window`), another site opens in the system
browser, and the unreadable name goes nowhere.

--self-drive  for a run where nobody can click: the first page opens a second one in a "new
              window"; that one follows the link to this server that asks for a new window;
              and the page that brings up follows the unreadable link that asks for a new
              window and then the plain unreadable link.
--stall       pass the shell's check, then never answer a page: the Connect page should give
              up waiting and offer Retry.
--slow N      the page arrives at once but draws nothing for N seconds, like an app whose
              script takes that long to start: the shell should show "Opening Conker…" for
              that time, not an empty window.
--app N       behave like Conker's dashboard: the HTML is an empty box and has finished loading
              at once, white at first; a script turns it dark after a third of N seconds (if
              the device is in dark mode) and draws the page after N. "The page has loaded" is
              true the whole time. The shell should show "Opening Conker…" until the page is
              drawn: never the white or the empty dark window.
"""

from __future__ import annotations

import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PAGE = """<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<title>Conker test double</title>
__SLOW__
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
<a id="blank" href="https://example.com/" target="_blank" rel="noopener noreferrer">Another site, in a new window</a>
<a id="blank-inside" href="/inside?new-window" target="_blank" rel="noopener noreferrer">A page on this server, in a new window</a>
<a id="blank-escape" target="_blank" rel="noopener noreferrer">A link the app cannot read, in a new window</a>
<button id="script-open" type="button">Another site, opened by a script</button>
<a id="escape">A link the app cannot read (bad name)</a>
<a id="escape2">A link the app cannot read (space in the name)</a>
<button id="escape3" type="button">Open the first of those as a new window</button>
<button id="frame" type="button">Frame a page from another origin that asks for the microphone</button>
<input id="file" type="file" aria-label="Choose a file">
<a id="download" href="/download" download="hello.txt">Download a file</a>
<button id="mic" type="button">Ask for the microphone</button>
<output id="result"></output>
<script>
  const SELF_DRIVE = __SELF_DRIVE__
  const $ = id => document.getElementById(id)
  $('origin').textContent = location.origin + location.pathname + location.search
  const internals = window.__TAURI_INTERNALS__
  const report = text => {
    $('ipc').textContent = text
    fetch('/report?ipc=' + encodeURIComponent(text.slice(0, 40)))
  }
  if (!internals) report('no bridge on this page')
  else internals.invoke('saved_server').then(value => report('ALLOWED (bad): ' + value), error => report('refused: ' + error))
  if (SELF_DRIVE && location.pathname === '/') setTimeout(() => window.open('/inside'), 500)
  // The same server under other names: loopback names a web view accepts and the app's parser does not.
  const other = name => location.protocol + '//' + name + ':' + location.port
  $('escape').href = other('xn--a.localhost') + '/escaped'
  $('escape2').href = other('a%20b.localhost') + '/escaped'
  $('blank-escape').href = $('escape').href
  $('escape3').onclick = () => window.open($('escape').href)
  $('script-open').onclick = () => window.open('https://example.com/', '_blank', 'noopener,noreferrer')
  if (SELF_DRIVE && location.pathname === '/inside' && !location.search) setTimeout(() => $('blank-inside').click(), 1500)
  if (SELF_DRIVE && location.search === '?new-window') {
    setTimeout(() => $('blank-escape').click(), 1500)
    setTimeout(() => { location.href = $('escape').href }, 4000)
  }
  $('frame').onclick = () => {
    const frame = document.createElement('iframe')
    frame.allow = 'microphone'
    frame.src = other(location.hostname === 'localhost' ? '127.0.0.1' : 'localhost') + '/frame'
    document.body.append(frame)
  }
  $('file').onchange = event => { $('result').textContent = 'file: ' + (event.target.files[0] || {}).name }
  $('mic').onclick = () => navigator.mediaDevices.getUserMedia({ audio: true }).then(
    stream => { stream.getTracks().forEach(track => track.stop()); $('result').textContent = 'microphone: allowed' },
    error => { $('result').textContent = 'microphone: ' + error.name })
</script>
"""

# A page that should never be seen in the app window: it says where it loaded and asks for the
# microphone, and reports both. `/frame` is the same page inside a frame.
ASKING = """<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>__KIND__</title>
<h1>__KIND__</h1>
<p>Loaded from <output id="origin"></output></p>
<p>Microphone: <output id="mic">waiting</output></p>
<script>
  const kind = '__KIND__'
  document.getElementById('origin').textContent = location.origin
  const report = text => {
    document.getElementById('mic').textContent = text
    fetch('/report?' + kind + '=' + encodeURIComponent(location.host + ' microphone ' + text))
  }
  fetch('/report?' + kind + '=' + encodeURIComponent(location.host + ' loaded'))
  if (!navigator.mediaDevices) report('not offered here')
  else navigator.mediaDevices.getUserMedia({ audio: true }).then(
    stream => { stream.getTracks().forEach(track => track.stop()); report('ALLOWED (bad)') },
    error => report('refused: ' + error.name))
</script>
"""

# --app: what a single-page app sends. Nothing to see until app.js has run.
APP = """<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Conker test double</title>
<link rel="stylesheet" href="/app.css">
<body>
<div id="root"></div>
<script type="module" src="/app.js"></script>
"""

APP_CSS = """html { background: #fff; color: #111; font: 16px/1.5 system-ui, sans-serif }
html.dark { background: #0b0b0c; color: #eee }
body { margin: 0; padding: 3rem 1.5rem }
"""

APP_JS = """const seconds = __APP__
const dark = matchMedia('(prefers-color-scheme: dark)').matches
setTimeout(() => document.documentElement.classList.toggle('dark', dark), seconds * 1000 / 3)
setTimeout(() => {
  document.getElementById('root').innerHTML =
    '<h1>Test double</h1><p>Drawn by a script ' + seconds + ' s after the page finished loading.</p>' +
    '<p>Loaded from<br>' + location.origin + location.pathname + '</p>'
  fetch('/report?drawn=' + encodeURIComponent('after ' + seconds + ' s'))
}, seconds * 1000)
"""

ROUTES = {
    "/": ("text/html; charset=utf-8", PAGE),
    "/inside": ("text/html; charset=utf-8", PAGE),
    "/health": ("application/json", '{"service": "gateway", "status": "ok"}'),
    "/manifest.webmanifest": ("application/manifest+json", '{"name": "Conker", "start_url": "/"}'),
    "/download": ("text/plain; charset=utf-8", "hello from the test double\n"),
    "/report": ("text/plain; charset=utf-8", "ok\n"),
    "/escaped": ("text/html; charset=utf-8", ASKING.replace("__KIND__", "escaped")),
    "/frame": ("text/html; charset=utf-8", ASKING.replace("__KIND__", "framed")),
    "/slow.js": ("text/javascript; charset=utf-8", "// took its time\n"),
    "/app.css": ("text/css; charset=utf-8", APP_CSS),
    "/app.js": ("text/javascript; charset=utf-8", APP_JS),
}


class Double(ThreadingHTTPServer):
    daemon_threads = True
    self_drive = False
    stall = False
    slow = 0
    app = 0


CHECKED = ("/health", "/manifest.webmanifest")


class Handler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        path = self.path.split("?")[0]
        if isinstance(self.server, Double) and self.server.stall and path not in CHECKED:
            time.sleep(600)
            return
        route = ROUTES.get(path)
        if route is None:
            self.send_error(404)
            return
        slow = self.server.slow if isinstance(self.server, Double) else 0
        if path == "/slow.js":
            time.sleep(slow)
        app = self.server.app if isinstance(self.server, Double) else 0
        if app and route[1] is PAGE:
            route = (route[0], APP)
        self_drive = isinstance(self.server, Double) and self.server.self_drive
        body = route[1].replace("__SELF_DRIVE__", "true" if self_drive else "false")
        body = body.replace("__APP__", str(app))
        # In the head and not deferred, so nothing of the page is drawn until it has arrived.
        body = body.replace("__SLOW__", '<script src="/slow.js"></script>' if slow else "").encode()
        self.send_response(200)
        self.send_header("Content-Type", route[0])
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)


def main(argv: list[str]) -> int:
    ports = [
        arg
        for index, arg in enumerate(argv)
        if arg.isdigit() and (index == 0 or argv[index - 1] not in ("--slow", "--app"))
    ]
    port = int(ports[0]) if ports else 8765
    print(
        f"Test double on http://127.0.0.1:{port} (emulator: http://10.0.2.2:{port}). Ctrl+C stops it."
    )
    server = Double(("127.0.0.1", port), Handler)
    server.self_drive = "--self-drive" in argv
    server.stall = "--stall" in argv
    if "--slow" in argv:
        server.slow = int(argv[argv.index("--slow") + 1])
    if "--app" in argv:
        server.app = int(argv[argv.index("--app") + 1])
    server.serve_forever()
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
