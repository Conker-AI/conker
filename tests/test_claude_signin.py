"""The Claude plan sign-in from Settings on a server (no SSH): the host helper's side.

A fake `conker providers claude login-relay` stands in for the subscription runtime's relay
(tests/test_subscription_runtime.py tests the relay itself against a fake Claude Code).
"""

from __future__ import annotations

import http.client
import json
import socketserver
import subprocess
import sys
import threading
import time
from collections.abc import Callable
from pathlib import Path

import pytest

from scripts import claude_signin, helper_restart, update_core
from scripts.backup_schedule import UPDATE_MARKERS
from scripts.claude_link import code_matches, link_state, sign_in_link
from scripts.claude_signin import ClaudeSignIn, ClaudeSignInError, relay_event, route

STATE = "s" * 43
LINK = (
    "https://claude.com/cai/oauth/authorize?code=true&client_id=synthetic&response_type=code"
    "&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback"
    "&scope=user%3Ainference&code_challenge=synthetic-challenge&code_challenge_method=S256"
    f"&state={STATE}"
)
LOCAL = LINK.replace(
    "https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback",
    "http%3A%2F%2Flocalhost%3A45454%2Fcallback",
)
CODE = "synthetic-authorization-code_0123456789#" + STATE
SECRET = "synthetic-credential-NEVER-LEAVES"

# `conker providers claude login-relay`, as the runtime's relay answers on stdout.
FAKE_RELAY = r"""
import json, os, sys, time
from pathlib import Path
mode, log = os.environ["FAKE_MODE"], Path(os.environ["FAKE_LOG"])
def emit(value):
    sys.stdout.write(json.dumps(value) + "\n")
    sys.stdout.flush()
if mode == "exit":
    sys.exit(1)
if mode == "silent":
    time.sleep(30)
    sys.exit(1)
if mode == "bad-link":
    sys.stdout.write("Opening browser %s\n" % os.environ["FAKE_SECRET"])
    emit({"event": "link", "url": os.environ["FAKE_LOCAL"]})
    emit({"event": "end", "outcome": "failed"})
    sys.exit(1)
emit({"event": "link", "url": os.environ["FAKE_LINK"]})
if mode == "early":  # says connected before any code was given
    emit({"event": "end", "outcome": "connected"})
    sys.exit(0)
if mode == "odd-end":  # an outcome that is not a string
    emit({"event": "end", "outcome": ["connected"]})
    sys.exit(0)
line = sys.stdin.readline()
with log.open("a", encoding="utf-8") as handle:
    handle.write(json.dumps(line) + "\n")
if not line:
    emit({"event": "end", "outcome": "canceled"})
    sys.exit(1)
if mode == "hold":
    time.sleep(30)
if mode == "reject":
    emit({"event": "end", "outcome": "failed"})
    sys.exit(1)
emit({"event": "end", "outcome": "connected"})
"""


class Runtime:
    """`conker providers claude status|logout`, as the helper reads them."""

    def __init__(self):
        self.connected, self.available, self.calls = False, True, []

    def __call__(self, argv, *, cwd, env, timeout, limit):
        self.calls.append(argv[-1])
        if not self.available:
            raise OSError("read failed")
        if argv[-1] == "logout":
            self.connected = False
        return json.dumps(
            {
                "available": True,
                "connected": self.connected,
                "runtime": "Claude Code",
                "models": ["sonnet", "opus", "haiku"] if self.connected else [],
                "credentialsIncluded": False,
            }
        ).encode()


class Harness(ClaudeSignIn):
    """The sign-in with what the tests look at: the runtime's answers, the processes it started."""

    runtime: Runtime
    started: list[tuple[list[str], subprocess.Popen]]
    log: Path
    make: Callable[..., Harness]


@pytest.fixture
def signin(tmp_path, monkeypatch):
    fake = tmp_path / "relay" / "fake_relay.py"
    fake.parent.mkdir()
    fake.write_text(FAKE_RELAY, encoding="utf-8")
    log = tmp_path / "relay" / "codes.jsonl"
    monkeypatch.setenv("FAKE_MODE", "normal")
    monkeypatch.setenv("FAKE_LOG", str(log))
    monkeypatch.setenv("FAKE_LINK", LINK)
    monkeypatch.setenv("FAKE_LOCAL", LOCAL)
    monkeypatch.setenv("FAKE_SECRET", SECRET)
    root = tmp_path / "deployment"
    (root / "state").mkdir(parents=True)
    runtime, started = Runtime(), []

    def popen(argv, **options):
        process = subprocess.Popen(argv, **options)
        started.append((argv, process))
        return process

    def make(layout="ubuntu", **options):
        made = Harness(
            root,
            root / "sources/companion",
            layout,
            command=lambda *arguments: [sys.executable, "-I", str(fake), *arguments],
            reader=runtime,
            popen=popen,
            **{"link_wait": 15.0, "code_wait": 15.0, **options},
        )
        made.runtime, made.started, made.log = runtime, started, log
        return made

    made = make()
    made.make = make
    yield made
    for _argv, process in started:
        if process.poll() is None:
            process.kill()
            process.wait(timeout=5)


def codes(signin) -> list[str]:
    if not signin.log.exists():
        return []
    return [json.loads(line) for line in signin.log.read_text(encoding="utf-8").splitlines()]


def wait_until(check, seconds=10.0):
    ends = time.monotonic() + seconds
    while time.monotonic() < ends:
        if check():
            return True
        time.sleep(0.05)
    return False


def test_the_link_is_only_the_code_page_link():
    assert sign_in_link(f"If the browser didn't open, visit: {LINK}\n") == LINK
    # Claude Code prints its link as a terminal hyperlink: OSC 8 around the same address.
    assert sign_in_link(f"visit: \x1b]8;;{LINK}\x07{LINK}\x1b]8;;\x07\n") == LINK
    assert link_state(LINK) == STATE
    for refused in (
        LOCAL,  # the localhost link only works in a browser on the server itself
        LINK.replace("https://claude.com", "http://claude.com"),
        LINK.replace("claude.com/cai", "claude.com.example.net/cai"),
        LINK.replace("https://claude.com", "https://user:pass@claude.com"),
        LINK.replace("https://claude.com", "https://claude.com:8443"),
        LINK.replace("S256", "plain"),
        LINK.replace(f"&state={STATE}", ""),
        LINK.replace("/oauth/authorize", "/oauth/elsewhere"),
        LINK.replace("platform.claude.com%2Foauth%2Fcode", "evil.example%2Foauth%2Fcode"),
        LINK + "&state=second",
        LINK + "x" * 4096,
    ):
        assert sign_in_link(refused) is None, refused


SHORT = "https://claude.ai/oauth/authorize?z-" + "aB3_-" * 8 + "xyz"


def test_the_short_link_counts_only_in_its_exact_form():
    """What Claude Code 2.1.354 and later print, on a line of its own or not."""
    assert sign_in_link(f"If the browser didn't open, visit: {SHORT}\n") == SHORT
    assert sign_in_link(f"{SHORT}\n") == SHORT
    for refused in (
        SHORT.replace("https:", "http:"),
        SHORT.replace("claude.ai", "claude.ai.example.net"),
        SHORT.replace("claude.ai", "user@claude.ai"),
        SHORT.replace("claude.ai", "claude.ai:8443"),
        SHORT.replace("/oauth/authorize", "/oauth/elsewhere"),
        SHORT.replace("?z-", "?"),
        SHORT + "&redirect_uri=https%3A%2F%2Fevil.example",
        SHORT + "#fragment",
        "https://claude.ai/oauth/authorize?z-short",
        SHORT + "x" * 128,
    ):
        assert sign_in_link(refused) is None, refused


def test_a_short_link_shows_no_state_so_only_the_shape_of_its_code_is_checked_here():
    assert link_state(SHORT) is None
    assert code_matches(CODE, SHORT)
    for refused in ("", "no-hash", CODE + "#again", CODE + "\n", "two words#" + STATE, None):
        assert not code_matches(refused, SHORT), refused


def test_a_code_belongs_to_its_link_by_the_state():
    assert code_matches(CODE, LINK)
    for refused in (
        "synthetic#" + "t" * 43,  # another sign-in's state
        CODE.replace("#", ""),
        CODE + "#more",
        " " + CODE,
        CODE.replace("synthetic", "syn thetic"),
        "#" + STATE,
        "c" * 513 + "#" + STATE,
    ):
        assert not code_matches(refused, LINK), refused
    assert not code_matches(CODE, LOCAL)


def test_sign_in_relays_the_link_and_one_code_then_reads_connected(signin):
    idle = signin.status()
    assert idle["available"] is True and idle["connected"] is False
    assert idle["codeEntry"] is False and idle["loginState"] == "idle"

    pending = signin.apply({"operation": "login", "billing": "subscription"})
    assert pending["loginState"] == "pending"
    assert pending["authorizationUrl"] == LINK and pending["codeEntry"] is True
    assert pending["loginId"].startswith("login_") and len(pending["loginId"]) == 38
    # Status reads during a sign-in do not ask the runtime (it cannot be connected meanwhile).
    calls = len(signin.runtime.calls)
    assert signin.status()["authorizationUrl"] == LINK
    assert len(signin.runtime.calls) == calls

    signin.runtime.connected = True  # what Claude Code saved in the runtime's own folder
    done = signin.apply({"operation": "code", "loginId": pending["loginId"], "code": CODE})
    assert codes(signin) == [CODE + "\n"]
    assert done["loginState"] == "complete" and done["connected"] is True
    assert done["models"] == ["sonnet", "opus", "haiku"]
    assert done["authorizationUrl"] is None and done["loginId"] is None
    assert done["codeEntry"] is False and done["problem"] is None
    assert CODE not in repr(vars(signin)) and STATE not in json.dumps(done)
    argv, process = signin.started[0]
    assert argv[-1] == "login-relay" and process.wait(timeout=5) == 0


def test_with_a_short_link_claude_code_refuses_a_code_from_another_sign_in(signin, monkeypatch):
    monkeypatch.setenv("FAKE_LINK", SHORT)
    monkeypatch.setenv("FAKE_MODE", "reject")
    pending = signin.apply({"operation": "login"})
    assert pending["authorizationUrl"] == SHORT and pending["codeEntry"] is True
    other = "synthetic-authorization-code#" + "t" * 43
    ended = signin.apply({"operation": "code", "loginId": pending["loginId"], "code": other})
    assert codes(signin) == [other + "\n"]
    assert ended["loginState"] == "failed" and ended["problem"] == "code_rejected"


def test_a_code_from_another_sign_in_is_never_sent(signin):
    pending = signin.apply({"operation": "login"})
    other = "synthetic-authorization-code#" + "t" * 43
    refused = signin.apply({"operation": "code", "loginId": pending["loginId"], "code": other})
    assert refused["loginState"] == "pending" and refused["codeEntry"] is True
    assert refused["problem"] == "code_mismatch"
    assert codes(signin) == []
    signin.runtime.connected = True
    assert signin.apply({"operation": "code", "loginId": pending["loginId"], "code": CODE})[
        "connected"
    ]
    assert codes(signin) == [CODE + "\n"]


def test_a_rejected_code_ends_the_sign_in_with_its_reason(signin, monkeypatch):
    monkeypatch.setenv("FAKE_MODE", "reject")
    pending = signin.apply({"operation": "login"})
    failed = signin.apply({"operation": "code", "loginId": pending["loginId"], "code": CODE})
    assert failed["loginState"] == "failed" and failed["problem"] == "code_rejected"
    assert failed["connected"] is False and failed["codeEntry"] is False
    assert CODE not in repr(vars(signin)) and CODE not in json.dumps(failed)
    with pytest.raises(ClaudeSignInError) as stale:
        signin.apply({"operation": "code", "loginId": pending["loginId"], "code": CODE})
    assert stale.value.status == 409
    assert codes(signin) == [CODE + "\n"]  # once, never again
    # A new sign-in starts over.
    assert signin.apply({"operation": "login"})["problem"] is None


def test_connected_before_the_owners_code_is_not_a_sign_in(signin, monkeypatch):
    monkeypatch.setenv("FAKE_MODE", "early")
    signin.apply({"operation": "login"})
    assert wait_until(lambda: signin.status()["loginState"] != "pending")
    status = signin.status()
    assert status["loginState"] == "failed" and status["problem"] == "sign_in_failed"
    assert codes(signin) == []


def test_the_code_is_single_use_while_it_is_checked(signin, monkeypatch):
    monkeypatch.setenv("FAKE_MODE", "hold")
    signin = signin.make(code_wait=0.3)
    pending = signin.apply({"operation": "login"})
    checking = signin.apply({"operation": "code", "loginId": pending["loginId"], "code": CODE})
    assert checking["loginState"] == "pending" and checking["codeEntry"] is False
    with pytest.raises(ClaudeSignInError) as second:
        signin.apply({"operation": "code", "loginId": pending["loginId"], "code": CODE})
    assert (second.value.status, second.value.code) == (409, "code_used")
    assert wait_until(lambda: len(codes(signin)) == 1)
    assert codes(signin) == [CODE + "\n"]


def test_a_sign_in_expires_and_its_process_is_stopped(signin):
    signin = signin.make(timeout=1.0)
    pending = signin.apply({"operation": "login"})
    assert wait_until(lambda: signin.status()["loginState"] == "expired")
    status = signin.status()
    assert status["authorizationUrl"] is None and status["codeEntry"] is False
    _argv, process = signin.started[-1]
    assert process.wait(timeout=10) is not None
    with pytest.raises(ClaudeSignInError):
        signin.apply({"operation": "code", "loginId": pending["loginId"], "code": CODE})
    # Closing the relay's input is what tells the runtime to stop Claude Code.
    assert codes(signin) in ([""], [])


def test_cancel_needs_the_exact_sign_in_and_stops_it(signin):
    pending = signin.apply({"operation": "login"})
    with pytest.raises(ClaudeSignInError):
        signin.apply({"operation": "cancel", "loginId": "login_" + "f" * 32})
    assert signin.status()["loginState"] == "pending"
    canceled = signin.apply({"operation": "cancel", "loginId": pending["loginId"]})
    assert canceled["loginState"] == "canceled" and canceled["authorizationUrl"] is None
    _argv, process = signin.started[-1]
    assert process.wait(timeout=10) is not None
    assert wait_until(lambda: codes(signin) == [""])  # the relay saw its input end


def test_only_one_sign_in_runs_at_a_time(signin):
    results, barrier = [], threading.Barrier(2)

    def start():
        barrier.wait()
        try:
            results.append(signin.apply({"operation": "login"})["loginState"])
        except ClaudeSignInError as error:
            results.append((error.status, error.code))

    threads = [threading.Thread(target=start) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)
    assert sorted(results, key=str) == sorted(["pending", (409, "sign_in_running")], key=str)
    assert len(signin.started) == 1
    with pytest.raises(ClaudeSignInError) as again:
        signin.apply({"operation": "login"})
    assert again.value.code == "sign_in_running"


@pytest.mark.parametrize("mode", ["exit", "bad-link"])
def test_no_usable_link_fails_closed(signin, monkeypatch, mode):
    monkeypatch.setenv("FAKE_MODE", mode)
    failed = signin.apply({"operation": "login"})
    assert failed["loginState"] == "failed" and failed["problem"] == "no_sign_in_link"
    assert failed["authorizationUrl"] is None and failed["codeEntry"] is False
    assert SECRET not in json.dumps(failed) and "localhost" not in json.dumps(failed)


def test_a_relay_that_prints_no_link_in_time_is_stopped(signin, monkeypatch):
    monkeypatch.setenv("FAKE_MODE", "silent")
    signin = signin.make(link_wait=0.5)
    failed = signin.apply({"operation": "login"})
    assert failed["loginState"] == "failed" and failed["problem"] == "no_sign_in_link"
    _argv, process = signin.started[-1]
    assert process.wait(timeout=10) is not None


def test_an_unreadable_runtime_is_not_connected_and_starts_nothing(signin):
    signin.runtime.available = False
    status = signin.status()
    assert status["available"] is False and status["connected"] is False
    assert status["problem"] == "runtime_unavailable" and status["models"] == []
    refused = signin.apply({"operation": "login"})
    assert refused["loginState"] == "idle" and refused["problem"] == "runtime_unavailable"
    assert signin.started == []


@pytest.mark.parametrize("hold", [".conker-recovery.json", ".conker-backup.lock", "update"])
def test_a_held_server_starts_no_sign_in(signin, hold):
    if hold == "update":
        (signin.root / "state/update").mkdir(parents=True)
        (signin.root / "state/update/active.json").write_text("{}", encoding="utf-8")
    else:
        (signin.root / hold).write_text("{}", encoding="utf-8")
    refused = signin.apply({"operation": "login"})
    assert refused["loginState"] == "idle" and refused["problem"] == "server_busy"
    assert signin.started == [] and signin.status()["problem"] is None


@pytest.mark.parametrize("marker", UPDATE_MARKERS)
@pytest.mark.parametrize("layout", ["ubuntu", "repository"])
def test_an_update_running_checking_or_held_starts_no_sign_in(signin, layout, marker):
    # Where each layout's updater keeps its markers: scripts/update_ubuntu.py in state/update,
    # scripts/update.py in the checkout's git path conker-update.
    if layout == "repository":
        subprocess.run(["git", "init", "-q", str(signin.root)], check=True, capture_output=True)
    signin = signin.make(layout=layout)
    directory = signin.root / ("state/update" if layout == "ubuntu" else ".git/conker-update")
    directory.mkdir(parents=True, exist_ok=True)
    live = update_core._token() + "\n" if marker == "update.lock" else "{}\n"
    (directory / marker).write_text(live, encoding="ascii")
    refused = signin.apply({"operation": "login"})
    assert refused["loginState"] == "idle" and refused["problem"] == "server_busy"
    assert signin.started == []


def test_a_checkout_whose_update_folder_cannot_be_found_is_held(signin):
    signin = signin.make(layout="repository")  # not a git checkout: git cannot say where it is
    refused = signin.apply({"operation": "login"})
    assert refused["loginState"] == "idle" and refused["problem"] == "server_busy"
    assert signin.started == []


def test_an_outcome_that_is_not_a_string_ends_the_sign_in_as_failed(signin, monkeypatch):
    for odd in (b'{"event": "end", "outcome": ["connected"]}', b'{"event": "end", "outcome": {}}'):
        assert relay_event(odd) is None
    monkeypatch.setenv("FAKE_MODE", "odd-end")
    signin.apply({"operation": "login"})
    assert wait_until(lambda: not signin.busy())
    status = signin.status()
    assert status["loginState"] == "failed" and status["problem"] == "sign_in_failed"


def test_a_watch_that_breaks_ends_the_sign_in_as_failed(signin, monkeypatch):
    def breaks(line):
        event = relay_event(line)
        if event and event[0] == "end":
            raise RuntimeError("unexpected")
        return event

    monkeypatch.setattr(claude_signin, "relay_event", breaks)
    monkeypatch.setenv("FAKE_MODE", "early")
    signin.apply({"operation": "login"})
    assert wait_until(lambda: not signin.busy())  # a new sign-in and the helper restart may go on
    status = signin.status()
    assert status["loginState"] == "failed" and status["problem"] == "sign_in_failed"
    _argv, process = signin.started[-1]
    assert process.wait(timeout=10) is not None


class Answers:
    def __init__(self, streaming=0):
        self.streaming = streaming

    def pause(self):
        return self.streaming

    def resume(self):
        pass


def test_no_sign_in_starts_once_the_helper_is_quiet_for_its_restart(signin, tmp_path):
    held = []
    assert helper_restart.quiet(Answers(), None, tmp_path / "update", held, signin)
    refused = signin.apply({"operation": "login"})
    assert refused["loginState"] == "idle" and refused["problem"] == "server_busy"
    assert signin.started == []


def test_a_restart_check_that_fails_lets_sign_ins_start_again(signin, tmp_path):
    held = []
    assert not helper_restart.quiet(Answers(streaming=1), None, tmp_path / "update", held, signin)
    assert signin.apply({"operation": "login"})["loginState"] == "pending"
    # One starting or waiting for its code keeps the helper from restarting.
    assert not helper_restart.quiet(Answers(), None, tmp_path / "update", held, signin)
    assert held == []


def test_connected_offers_only_disconnect(signin):
    signin.runtime.connected = True
    refused = signin.apply({"operation": "login"})
    assert refused["connected"] is True and refused["loginState"] == "idle"
    assert refused["problem"] is None and signin.started == []
    assert signin.apply({"operation": "logout"})["connected"] is False
    assert signin.runtime.calls[-2:] == ["logout", "status"]


@pytest.mark.parametrize(
    "value",
    [
        None,
        [],
        {"operation": "login", "billing": "api"},  # Console billing is not offered on a server
        {"operation": "login", "billing": "subscription", "extra": 1},
        {"operation": "shell"},
        {"operation": "logout", "connectionId": "x"},
        {"operation": "code", "loginId": "login_" + "a" * 32},
        {"operation": "code", "loginId": "login_" + "a" * 32, "code": 5},
    ],
)
def test_unknown_or_extra_operations_are_refused(signin, value):
    status, answer = route(signin, "POST", value)
    assert status in {409, 422} and set(answer) == {"error"}
    assert signin.started == []


def test_refusals_never_echo_the_request(signin):
    pending = signin.apply({"operation": "login"})
    status, answer = route(
        signin,
        "POST",
        {"operation": "code", "loginId": pending["loginId"], "code": CODE + "#" + SECRET},
    )
    assert status == 422 and answer == {"error": "invalid_code"}
    status, answer = route(signin, "POST", {"operation": SECRET})
    assert SECRET not in json.dumps(answer)
    assert codes(signin) == []
    assert route(None, "GET", None) == (503, {"error": "runtime_unavailable"})


def test_the_helper_socket_answers_claude(signin, tmp_path):
    """The helper's own HTTP handler (TCP here; the helper serves it on its private Unix socket)."""
    from scripts.provider_control import ProviderControl, handler

    source = tmp_path / "source"
    source.mkdir()
    control = ProviderControl(tmp_path / "control", source, "ubuntu")

    class Server(socketserver.ThreadingTCPServer):
        daemon_threads = True

    with Server(("127.0.0.1", 0), handler(control, claude=signin)) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:

            def call(method, body=None):
                host, port = server.server_address[:2]
                connection = http.client.HTTPConnection(str(host), int(port), timeout=30)
                try:
                    payload = json.dumps(body).encode() if body is not None else None
                    headers = {"Content-Type": "application/json"} if payload else {}
                    connection.request(method, "/claude", body=payload, headers=headers)
                    response = connection.getresponse()
                    return response.status, json.loads(response.read())
                finally:
                    connection.close()

            code, idle = call("GET")
            assert code == 200 and idle["codeEntry"] is False
            code, pending = call("POST", {"operation": "login"})
            assert code == 200 and pending["authorizationUrl"] == LINK
            assert call("POST", {"operation": "login"}) == (409, {"error": "sign_in_running"})
            code, _ = call("POST", {"operation": "cancel", "loginId": pending["loginId"]})
            assert code == 200
        finally:
            server.shutdown()


def test_the_helper_starts_the_relay_through_the_launcher(tmp_path):
    root = tmp_path / "deployment"
    signin = ClaudeSignIn(root, tmp_path / "source", "ubuntu")
    assert signin.command("login-relay") == [
        "bash",
        str((tmp_path / "source").resolve() / "conker"),
        "providers",
        "claude",
        "login-relay",
    ]
    assert Path(signin.command("status")[1]).name == "conker"
