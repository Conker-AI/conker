"""The Claude plan sign-in from Settings on a server, with no SSH: the host helper's side.

Claude Code signs in inside the subscription runtime, as `conker providers claude login` does from
a terminal; here the dashboard stands in for the terminal. The helper (scripts/provider_control.py,
`/claude`) starts `conker providers claude login-relay`. The runtime's relay
(services/subscriptions/subscription_runtime.py) answers with JSON lines only: the sign-in link,
then how the sign-in ended. The owner opens the link anywhere, signs in, and pastes the code the
page shows; the helper sends that code to the relay once, and only if it was made for this link
(scripts/claude_link.py). Claude Code keeps the credentials in the runtime's own folder. None of
them pass here, and nothing Claude Code prints reaches the gateway. One sign-in at a time; it ends
after ten minutes, on cancel, or when Claude Code finishes. Answers are fixed codes, never output.
"""

from __future__ import annotations

import contextlib
import hmac
import json
import os
import re
import signal
import subprocess
import threading
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from scripts.backup_schedule import update_directory, update_marked
from scripts.claude_link import CODE, code_matches, sign_in_link
from scripts.host_ops_reads import holds, read_command

TIMEOUT = 600.0  # a sign-in waits this long for its code
LINK_WAIT = 20.0  # for Claude Code's link; the gateway waits 45 s for this answer
CODE_WAIT = 20.0  # for Claude Code to check the code; later, status reads show how it ended
STOP_GRACE = 5.0  # after the relay's input ends, before its process group is killed
MAX_OUTPUT = 65536
LOGIN_ID = re.compile(r"login_[0-9a-f]{32}")
MODEL = re.compile(r"[a-z][a-z0-9.-]{0,39}")
OUTCOMES = frozenset({"connected", "failed", "canceled", "expired"})


class ClaudeSignInError(ValueError):
    def __init__(self, status: int, code: str):
        super().__init__(code)
        self.status, self.code = status, code


def invalid(code: str = "invalid_operation") -> ClaudeSignInError:
    return ClaudeSignInError(422, code)


@dataclass(eq=False)
class Attempt:
    login_id: str
    process: Any
    url: str | None = None
    code_sent: bool = False
    state: str = "pending"  # then complete, failed, expired or canceled
    problem: str | None = None
    timer: threading.Timer | None = None


class ClaudeSignIn:
    def __init__(
        self,
        root: Path,
        source: Path,
        layout: str,
        *,
        command: Callable[..., list[str]] | None = None,
        reader=read_command,
        popen: Callable[..., subprocess.Popen] = subprocess.Popen,
        timeout: float = TIMEOUT,
        link_wait: float = LINK_WAIT,
        code_wait: float = CODE_WAIT,
        stop_grace: float = STOP_GRACE,
    ):
        if layout not in {"ubuntu", "repository"}:
            raise ValueError("Unknown installation layout.")
        self.root, self.source, self.layout = root.resolve(), source.resolve(), layout
        self.command = command or self._launcher
        self.reader, self.popen = reader, popen
        self.timeout, self.link_wait, self.code_wait = timeout, link_wait, code_wait
        self.stop_grace = stop_grace
        self.lock = threading.Condition()
        self.attempt: Attempt | None = None
        self.starting = False
        self.closing = False  # the helper is about to restart (scripts/helper_restart.py)

    def _launcher(self, *arguments: str) -> list[str]:
        return ["bash", str(self.source / "conker"), "providers", "claude", *arguments]

    def busy(self) -> bool:
        """A sign-in is starting or waiting for its code (the helper does not restart then)."""
        with self.lock:
            return self.starting or (self.attempt is not None and self.attempt.state == "pending")

    def close(self) -> bool:
        """Refuse new sign-ins from now on, unless one is starting or waiting (then False)."""
        with self.lock:
            if self.busy():
                return False
            self.closing = True
            return True

    def reopen(self) -> None:
        with self.lock:
            self.closing = False

    def status(self) -> dict:
        with self.lock:
            attempt, live = self.attempt, self.busy()
            if attempt is None:
                view = {"loginState": "idle", "loginId": None, "url": None, "entry": False}
            elif attempt.state == "pending":
                view = {
                    "loginState": "pending",
                    "loginId": attempt.login_id,
                    "url": attempt.url,
                    "entry": attempt.url is not None and not attempt.code_sent,
                }
            else:
                view = {"loginState": attempt.state, "loginId": None, "url": None, "entry": False}
            problem = attempt.problem if attempt else None
        # The runtime cannot be connected while a sign-in waits (one starts only when it is not).
        runtime = (
            {"available": True, "connected": False, "models": [], "problem": None}
            if live
            else self._runtime()
        )
        return {
            "available": runtime["available"],
            "connected": runtime["connected"],
            "loginState": view["loginState"],
            "loginId": view["loginId"],
            "authorizationUrl": view["url"],
            "credentialsIncluded": False,
            "runtime": "Claude Code",
            "models": runtime["models"],
            "codeEntry": view["entry"],
            "problem": runtime["problem"] or (None if runtime["connected"] else problem),
        }

    def apply(self, value: object) -> dict:
        if not isinstance(value, dict) or not isinstance(value.get("operation"), str):
            raise invalid()
        operation = value["operation"]
        if operation == "login":
            # Only the plan: Console billing makes an API key that spends per call.
            billing = value.get("billing", "subscription")
            if not set(value) <= {"operation", "billing"} or billing != "subscription":
                raise invalid()
            return self._login()
        if operation == "logout" and set(value) == {"operation"}:
            return self._logout()
        if operation not in {"code", "cancel"}:
            raise invalid()
        keys = {"operation", "loginId", "code"} if operation == "code" else {"operation", "loginId"}
        login_id = value.get("loginId")
        if set(value) != keys or not isinstance(login_id, str) or not LOGIN_ID.fullmatch(login_id):
            raise invalid()
        if operation == "cancel":
            return self._cancel(login_id)
        if not isinstance(value["code"], str):
            raise invalid("invalid_code")
        return self._code(login_id, value["code"])

    def _login(self) -> dict:
        with self.lock:
            if self.busy():
                raise ClaudeSignInError(409, "sign_in_running")
            closing, self.starting = self.closing, not self.closing
        try:
            # Expected refusals answer with the state and why, so the card can say it.
            runtime = None if closing or self._held() else self._runtime()
            if runtime is None or not runtime["available"] or runtime["connected"]:
                with self.lock:
                    self.starting = False
                problem = "server_busy" if runtime is None else runtime["problem"]
                return {**self.status(), **({"problem": problem} if problem else {})}
            process = self.popen(
                self.command("login-relay"),
                cwd=self.root,
                env=self._environment(),
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,  # never read: it may hold whatever Docker printed
                start_new_session=os.name == "posix",
            )
        except (OSError, subprocess.SubprocessError):
            with self.lock:
                self.starting = False
            raise ClaudeSignInError(503, "runtime_unavailable") from None
        except BaseException:
            with self.lock:
                self.starting = False
            raise
        attempt = Attempt("login_" + uuid.uuid4().hex, process)
        with self.lock:
            self.attempt, self.starting = attempt, False
        try:
            threading.Thread(target=self._watch, args=(attempt,), daemon=True).start()
            attempt.timer = threading.Timer(self.timeout, self._end, (attempt, "expired"))
            attempt.timer.daemon = True
            attempt.timer.start()
        except BaseException:
            self._end(attempt, "failed", "sign_in_failed")
            raise
        with self.lock:
            self.lock.wait_for(
                lambda: attempt.url is not None or attempt.state != "pending", self.link_wait
            )
            linked = attempt.url is not None
        if not linked:
            self._end(attempt, "failed", "no_sign_in_link")
        return self.status()

    def _code(self, login_id: str, code: str) -> dict:
        broken = False
        with self.lock:
            attempt = self._live(login_id)
            if attempt.url is None or attempt.code_sent:
                raise ClaudeSignInError(409, "code_used")
            if not CODE.fullmatch(code):
                raise invalid("invalid_code")
            if not code_matches(code, attempt.url):
                # Made for another sign-in (or someone else's): never sent; this one waits on.
                attempt.problem = "code_mismatch"
            else:
                attempt.code_sent, attempt.problem = True, None  # one code, even if writing fails
                try:
                    attempt.process.stdin.write(code.encode("ascii") + b"\n")
                    attempt.process.stdin.flush()
                except (OSError, ValueError):
                    broken = True
                else:
                    self.lock.wait_for(lambda: attempt.state != "pending", self.code_wait)
        if broken:
            self._end(attempt, "failed", "sign_in_failed")
        return self.status()

    def _cancel(self, login_id: str) -> dict:
        with self.lock:
            attempt = self._live(login_id)
        self._end(attempt, "canceled")
        return self.status()

    def _logout(self) -> dict:
        if self.busy():
            raise ClaudeSignInError(409, "sign_in_running")
        try:
            self._read("logout")
        except (OSError, subprocess.SubprocessError):
            raise ClaudeSignInError(503, "runtime_unavailable") from None
        with self.lock:
            self.attempt = None
        return self.status()

    def _live(self, login_id: str) -> Attempt:
        attempt = self.attempt
        if (
            attempt is None
            or attempt.state != "pending"
            or not hmac.compare_digest(attempt.login_id, login_id)
        ):
            raise ClaudeSignInError(409, "no_sign_in")
        return attempt

    def _end(self, attempt: Attempt, state: str, problem: str | None = None) -> None:
        """The one way a sign-in ends; whichever comes first (code checked, cancel, timeout) wins."""
        with self.lock:
            if attempt.state != "pending":
                return
            attempt.state, attempt.problem, attempt.url = state, problem, None
            self.lock.notify_all()
        if attempt.timer is not None:
            attempt.timer.cancel()
        self._stop(attempt.process)

    def _stop(self, process) -> None:
        """End the relay's input: the runtime then stops Claude Code. Kill it if it lingers."""
        with contextlib.suppress(OSError, ValueError):
            process.stdin.close()
        try:
            process.wait(timeout=self.stop_grace)
            return
        except subprocess.TimeoutExpired:
            pass
        with contextlib.suppress(OSError):
            if os.name == "posix":
                os.killpg(process.pid, signal.SIGKILL)
            else:
                process.kill()
        with contextlib.suppress(subprocess.TimeoutExpired):
            process.wait(timeout=self.stop_grace)

    def _watch(self, attempt: Attempt) -> None:
        """Settle the sign-in once the relay exits; anything unexpected fails it, never leaves it
        pending (that would block new sign-ins and the helper's restart)."""
        try:
            ending: tuple[str, str | None] = self._ending(attempt)
        except Exception:
            ending = ("failed", "sign_in_failed")
        self._end(attempt, *ending)

    def _ending(self, attempt: Attempt) -> tuple[str, str | None]:
        """Read the relay's JSON lines (bounded) until it exits: how the sign-in ended, and why."""
        outcome, total = None, 0
        try:
            for line in iter(lambda: attempt.process.stdout.readline(8192), b""):
                total += len(line)
                if total > MAX_OUTPUT:
                    continue  # drained, never read
                event = relay_event(line)
                if event and event[0] == "link":
                    with self.lock:
                        if attempt.state == "pending" and attempt.url is None:
                            attempt.url = event[1]
                            self.lock.notify_all()
                elif event and outcome is None:
                    outcome = event[1]
        except (OSError, ValueError):
            pass
        try:
            code = attempt.process.wait(timeout=self.stop_grace)
        except subprocess.TimeoutExpired:
            code = None
        with self.lock:
            sent, linked = attempt.code_sent, attempt.url is not None
        if code == 0 and outcome == "connected" and sent:
            return "complete", None
        if not linked:
            return "failed", "no_sign_in_link"
        return "failed", "code_rejected" if sent else "sign_in_failed"

    def _held(self) -> bool:
        """A recovery, a backup or an update (running, checking, cut off or held) holds the server;
        each may stop the runtime. A checkout whose update folder git cannot name counts as held."""
        if any(holds(self.root).values()):
            return True
        if self.layout == "ubuntu":
            directory = self.root / "state" / "update"  # scripts/update_ubuntu.py
        else:
            directory = update_directory(self.root)  # scripts/update.py: git path conker-update
        return directory is None or update_marked(directory)

    def _runtime(self) -> dict:
        """Claude Code's own answer inside the runtime; anything unreadable is not connected."""
        try:
            value = json.loads(self._read("status"))
            models = value["models"]
            if (
                value.get("credentialsIncluded") is not False
                or type(value.get("available")) is not bool
                or type(value.get("connected")) is not bool
                or not isinstance(models, list)
                or len(models) > 20
                or any(not isinstance(item, str) or not MODEL.fullmatch(item) for item in models)
            ):
                raise ValueError()
        except (
            OSError,
            subprocess.SubprocessError,
            ValueError,
            TypeError,
            KeyError,
            RecursionError,
        ):
            return {
                "available": False,
                "connected": False,
                "models": [],
                "problem": "runtime_unavailable",
            }
        connected = value["available"] and value["connected"]
        return {
            "available": value["available"],
            "connected": connected,
            "models": models if connected else [],
            "problem": None if value["available"] else "runtime_unavailable",
        }

    def _read(self, action: str) -> bytes:
        return self.reader(
            self.command(action), cwd=self.root, env=self._environment(), timeout=30, limit=16384
        )

    def _environment(self) -> dict[str, str]:
        return {
            **os.environ,
            "CONKER_LAYOUT": self.layout,
            "CONKER_DEPLOY_DIR": str(self.root),
            "NO_COLOR": "1",
        }


def relay_event(line: bytes) -> tuple[str, str] | None:
    """One relay line: ("link", url) for a link sign_in_link() accepts as it is, or
    ("end", outcome). Anything else is dropped unread."""
    try:
        value = json.loads(line)
    except (ValueError, RecursionError):
        return None
    if not isinstance(value, dict):
        return None
    if set(value) == {"event", "url"} and value["event"] == "link":
        url = value["url"]
        return ("link", url) if isinstance(url, str) and sign_in_link(url) == url else None
    if set(value) == {"event", "outcome"} and value["event"] == "end":
        outcome = value["outcome"]
        return ("end", outcome) if isinstance(outcome, str) and outcome in OUTCOMES else None
    return None


def route(signin: ClaudeSignIn | None, method: str, body: object) -> tuple[int, dict]:
    """The helper socket's /claude route. Answers are fixed codes, never input or output."""
    try:
        if signin is None:
            raise ClaudeSignInError(503, "runtime_unavailable")
        if method == "GET":
            return 200, signin.status()
        if method == "POST":
            return 200, signin.apply(body)
        raise ClaudeSignInError(404, "unsupported_operation")
    except ClaudeSignInError as error:
        return error.status, {"error": error.code}
    except (OSError, subprocess.SubprocessError):
        return 503, {"error": "runtime_unavailable"}
