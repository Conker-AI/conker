"""The subscription runtime's `login-relay`: Claude Code's sign-in for Settings on a server.

The fake Claude Code prints what Claude Code 2.1.310 prints for `claude auth login` with no
browser to open (its link as a terminal hyperlink, then a prompt without a newline), reads the
pasted `code#state` line from stdin, and ends the way the real one does.
"""

import contextlib
import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(ROOT / "services" / "subscriptions"))
import subscription_runtime  # noqa: E402

STATE = "s" * 43
LINK = (
    "https://claude.com/cai/oauth/authorize?code=true&client_id=synthetic&response_type=code"
    "&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback"
    "&scope=user%3Ainference&code_challenge=synthetic&code_challenge_method=S256"
    f"&state={STATE}"
)
CODE = b"synthetic-code#" + STATE.encode()
SECRET = "synthetic-credential-STAYS-IN-THE-RUNTIME"

FAKE_CLAUDE = r"""
import json, os, sys, time
from pathlib import Path
mode, log, link = os.environ["FAKE_MODE"], Path(os.environ["FAKE_LOG"]), os.environ["FAKE_LINK"]
out = sys.stdout
out.write("Opening browser to sign in…\n")
if mode == "local-only":
    out.write("If the browser didn't open, visit: " + link.replace("https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback", "http%3A%2F%2Flocalhost%3A4545%2Fcallback") + "\n")
    out.flush()
    sys.exit(1)
out.write("If the browser didn't open, visit: \x1b]8;;" + link + "\x07" + link + "\x1b]8;;\x07\n")
out.write("Paste code here if prompted > ")
out.flush()
if mode == "no-code":  # ends well without reading the owner's code
    sys.exit(0)
line = sys.stdin.readline()
with log.open("a", encoding="utf-8") as handle:
    handle.write(json.dumps(line) + "\n")
if line.strip() == os.environ["FAKE_CODE"]:
    out.write("saved credentials " + os.environ["FAKE_SECRET"] + "\nLogin successful.\n")
    sys.exit(0)
sys.stderr.write("Login failed: Authentication failed: Invalid authorization code\n")
sys.exit(1)
"""


@pytest.fixture
def relay(tmp_path, monkeypatch):
    fake = tmp_path / "bin" / "fake_claude.py"
    fake.parent.mkdir()
    fake.write_text(FAKE_CLAUDE, encoding="utf-8")
    log = tmp_path / "pasted.jsonl"
    for key, value in {
        "SUBSCRIPTIONS_STATE": str(tmp_path / "state"),
        "SUBSCRIPTIONS_CLAUDE": str(tmp_path / "absent-claude"),
        "HOME": str(tmp_path / "home"),
        "FAKE_MODE": "normal",
        "FAKE_LOG": str(log),
        "FAKE_LINK": LINK,
        "FAKE_CODE": CODE.decode(),
        "FAKE_SECRET": SECRET,
    }.items():
        monkeypatch.setenv(key, value)
    # native_claude.environment() passes on only its allowlist; the fake needs its settings.
    import native_claude

    keep = native_claude.environment
    monkeypatch.setattr(
        native_claude,
        "environment",
        lambda home: {
            **keep(home),
            **{key: os.environ[key] for key in os.environ if key.startswith("FAKE_")},
        },
    )

    class Run:
        def __init__(self, deadline=60.0):
            read, self.write = os.pipe()
            self.source = os.fdopen(read, "rb")
            self.events, self.children = [], []
            self.code: int | None = None

            def popen(argv, **options):
                child = subprocess.Popen(argv, **options)
                self.children.append(child)
                return child

            def work():
                self.code = subscription_runtime.login_relay(
                    command=[sys.executable, "-I", str(fake)],
                    source=self.source,
                    emit=self.events.append,
                    popen=popen,
                    deadline=deadline,
                )

            self.thread = threading.Thread(target=work, daemon=True)
            self.thread.start()

        def send(self, data: bytes):
            os.write(self.write, data)

        def close(self):
            os.close(self.write)

        def finish(self, timeout=30):
            self.thread.join(timeout)
            assert not self.thread.is_alive()
            return self.events

        def pasted(self):
            if not log.exists():
                return []
            return [json.loads(row) for row in log.read_text(encoding="utf-8").splitlines()]

    runs = []

    def start(**options):
        run = Run(**options)
        runs.append(run)
        return run

    yield start
    for run in runs:
        for child in run.children:
            if child.poll() is None:
                child.kill()
        with contextlib.suppress(OSError):
            run.close()


def wait_for_link(run, timeout=30):
    ends = time.monotonic() + timeout
    while time.monotonic() < ends and not run.events:
        time.sleep(0.05)
    assert run.events and run.events[0] == {"event": "link", "url": LINK}


def test_only_the_link_and_the_outcome_leave_the_runtime(relay):
    run = relay()
    wait_for_link(run)
    run.send(CODE + b"\n")
    events = run.finish()
    run.close()
    assert events == [{"event": "link", "url": LINK}, {"event": "end", "outcome": "connected"}]
    assert run.code == 0
    assert run.pasted() == [CODE.decode() + "\n"]
    assert SECRET not in json.dumps(events)
    assert run.children[0].poll() == 0


def test_the_short_link_of_newer_claude_code_is_relayed(relay, monkeypatch):
    short = "https://claude.ai/oauth/authorize?z-" + "a" * 43
    monkeypatch.setenv("FAKE_LINK", short)
    run = relay()
    run.send(CODE + b"\n")
    events = run.finish()
    run.close()
    assert events == [{"event": "link", "url": short}, {"event": "end", "outcome": "connected"}]


def test_a_code_claude_code_refuses_ends_failed(relay):
    run = relay()
    wait_for_link(run)
    run.send(b"synthetic-wrong#" + STATE.encode() + b"\n")
    assert run.finish()[-1] == {"event": "end", "outcome": "failed"}
    run.close()
    assert run.code == 1


def test_claude_code_ending_before_the_owners_code_is_not_connected(relay, monkeypatch):
    monkeypatch.setenv("FAKE_MODE", "no-code")
    run = relay()
    wait_for_link(run)
    assert run.finish()[-1] == {"event": "end", "outcome": "failed"}
    assert run.code == 1


def test_the_end_of_input_stops_claude_code(relay):
    run = relay()
    wait_for_link(run)
    run.close()  # the helper canceled, timed out or went away
    assert run.finish()[-1] == {"event": "end", "outcome": "canceled"}
    assert run.children[0].poll() is not None
    assert run.pasted() == []


def test_the_deadline_stops_claude_code(relay):
    run = relay(deadline=1.0)
    wait_for_link(run)
    assert run.finish()[-1] == {"event": "end", "outcome": "expired"}
    assert run.children[0].poll() is not None


def test_a_localhost_link_is_never_relayed(relay, monkeypatch):
    monkeypatch.setenv("FAKE_MODE", "local-only")
    run = relay()
    assert run.finish() == [{"event": "end", "outcome": "failed"}]


def test_the_launcher_names_login_relay():
    assert subscription_runtime.main(["export"]) == 2
