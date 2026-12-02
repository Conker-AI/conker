"""The Claude plan runtime of the source-built server layout: official Claude Code, in its own box.

`serve` is the container's command (services/subscriptions/Dockerfile). It runs the private bridge
of workspace_providers.py at 127.0.0.1:8070 inside Pi's network namespace: Pi asks it for
Claude plan answers with the inference key, and ChatGPT answers go on to the host's ChatGPT worker
(chatgpt_relay.py). The sign-in lives in /state, this service's own folder.

`login`, `status` and `logout` are what `conker providers claude ...` runs in the container. Login
is the CLI's own sign-in in the owner's terminal: Claude Code prints a link, the owner opens it on
any device, signs in, and pastes the code the page shows back into the terminal. `login-relay` is
the same sign-in for Settings, where the host helper stands in for the terminal. No token is
copied into or out of Conker.
"""

from __future__ import annotations

import json
import os
import queue
import subprocess
import sys
import threading
import time
from collections.abc import Callable
from pathlib import Path

PORT = 8070
SOCKET = "/run/conker-chatgpt/inference.sock"


def watch_namespace(net=Path("/sys/class/net"), every=2.0, stop=os._exit):
    """Exit when the shared network namespace is left with loopback only.

    This service joins Pi's network namespace (network_mode: service:pi). When Pi's container
    restarts (Pi restarts itself to finish "Delete forever", or crashes), Docker gives Pi a new
    namespace and this service keeps the old one: only loopback, so Pi's requests never arrive.
    Exiting lets Docker's restart policy start it again inside Pi's new namespace.
    services/decisions/server.py keeps the same function (its image has only that folder).
    """

    def links():
        return {path.name for path in net.iterdir()} - {"lo"}

    if not net.is_dir() or not links():
        return None  # not in a container with a network (tests, the Windows workspace)

    def run():
        while links():
            time.sleep(every)
        print(
            "Pi's network namespace is gone; exiting so Docker starts this service in the new one.",
            file=sys.stderr,
            flush=True,
        )
        stop(1)

    thread = threading.Thread(target=run, name="namespace-watch", daemon=True)
    thread.start()
    return thread


def paths(environ=os.environ) -> tuple[Path, Path]:
    """This runtime's state folder and the Claude Code executable."""
    return (
        Path(environ.get("SUBSCRIPTIONS_STATE", "/state")),
        Path(environ.get("SUBSCRIPTIONS_CLAUDE", "/opt/claude/bin/claude")),
    )


def configuration(environ=os.environ) -> dict:
    """The bridge's settings, as the Windows workspace keeps them in its configuration file."""
    state, claude = paths(environ)
    return {
        "native_providers": {
            "control_key": environ.get("SUBSCRIPTIONS_CONTROL_KEY", ""),
            "inference_key": environ.get("SUBSCRIPTIONS_INFERENCE_KEY", ""),
            "state": str(state),
            "claude": str(claude),
            "codex": "",
        }
    }


def prepare(environ=os.environ) -> Path:
    """The sign-in folder (CLAUDE_CONFIG_DIR) and HOME, private to this runtime."""
    state, _ = paths(environ)
    home = state / "claude-auth"
    for folder in (home, Path(environ.get("HOME", str(state / "home")))):
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    return home


def serve():
    import uvicorn
    from chatgpt_relay import ChatGPTRelay
    from workspace_providers import create_app

    prepare()
    watch_namespace()
    app = create_app(
        configuration(),
        chatgpt_relay=ChatGPTRelay(Path(os.environ.get("SUBSCRIPTIONS_CHATGPT_SOCKET", SOCKET))),
    )
    uvicorn.run(app, host="127.0.0.1", port=PORT, proxy_headers=False, access_log=False)


def login():
    from native_claude import environment

    home = prepare()
    _, claude = paths()
    # The same environment the runtime gives Claude Code for answers, plus the terminal it draws in.
    variables = {**environment(home), "TERM": os.environ.get("TERM", "xterm")}
    os.chdir(home)
    os.execve(str(claude), [str(claude), "auth", "login", "--claudeai"], variables)


RELAY_SECONDS = 11 * 60  # the host helper ends a sign-in after 10 minutes; this is the backstop
RELAY_OUTPUT = 262144
RELAY_LINE = 4096


def login_relay(
    command: list[str] | None = None,
    source=None,
    emit=None,
    popen: Callable[..., subprocess.Popen] = subprocess.Popen,
    deadline: float = RELAY_SECONDS,
) -> int:
    """`login-relay`: Claude Code's own sign-in for Settings on a server (scripts/claude_signin.py).

    The host helper talks to this over stdin and stdout, through `docker compose exec -T`. Claude
    Code's output stays here: out go JSON lines only, {"event": "link", "url": ...} once, with the
    link sign_in_link() accepts, then {"event": "end", "outcome": ...}. In comes one line, the
    code the sign-in page showed, given to Claude Code once. The end of the input (the helper
    canceled, timed out or went away) or the deadline stops Claude Code, so none is left behind.
    """
    from claude_link import sign_in_link
    from native_claude import environment, stop_inference_process

    home = prepare()
    _, claude = paths()
    source = source or sys.stdin.buffer

    def say(value):
        if emit:
            return emit(value)
        sys.stdout.write(json.dumps(value) + "\n")
        sys.stdout.flush()

    child = popen(
        command or [str(claude), "auth", "login", "--claudeai"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        env=environment(home),
        cwd=home,
        start_new_session=os.name == "posix",
    )
    talk, hear = child.stdin, child.stdout  # both pipes, as asked for above
    if talk is None or hear is None:
        stop_inference_process(child)
        return 1
    events = queue.Queue()

    def output():
        total, found = 0, False
        for line in iter(lambda: hear.readline(16384), b""):
            total += len(line)
            if not found and total <= RELAY_OUTPUT:
                link = sign_in_link(line.decode(errors="replace"))
                if link:
                    found = True
                    events.put(("link", link))
        events.put(("exit", None))

    def owner():
        line = source.readline(RELAY_LINE)
        if line.endswith(b"\n"):
            events.put(("code", line))
            while source.readline(RELAY_LINE):
                pass  # only one code; the end of the input still cancels
        events.put(("eof", None))

    for work in (output, owner):
        threading.Thread(target=work, daemon=True).start()
    ends, sent, outcome = time.monotonic() + deadline, False, None
    try:
        while outcome is None:
            try:
                kind, value = events.get(timeout=max(0.0, ends - time.monotonic()))
            except queue.Empty:
                outcome = "expired"
                break
            if kind == "link":
                say({"event": "link", "url": value})
            elif kind == "code" and not sent:
                sent = True
                talk.write(value.rstrip(b"\r\n") + b"\n")
                talk.flush()
            elif kind == "eof":
                outcome = "canceled"
            elif kind == "exit":
                child.wait(timeout=10)
                outcome = "connected" if child.returncode == 0 and sent else "failed"
    except (OSError, ValueError, subprocess.TimeoutExpired):
        outcome = "failed"
    finally:
        stop_inference_process(child)
    say({"event": "end", "outcome": outcome})
    return 0 if outcome == "connected" else 1


def account(operation: str) -> dict:
    """status or logout, through the same Claude Code wrapper the bridge uses."""
    from native_claude import Claude

    home = prepare()
    _, claude = paths()
    runtime = Claude(claude, home)
    value = runtime.apply({"operation": "logout"}) if operation == "logout" else runtime.status()
    shown = ("available", "connected", "runtime", "models", "credentialsIncluded")
    return {key: value[key] for key in shown}


def main(argv: list[str]) -> int:
    if len(argv) != 1 or argv[0] not in {"serve", "login", "login-relay", "status", "logout"}:
        print("Use subscription_runtime.py serve|login|login-relay|status|logout", file=sys.stderr)
        return 2
    if argv[0] == "serve":
        serve()
    elif argv[0] == "login":
        login()
    elif argv[0] == "login-relay":
        return login_relay()
    else:
        print(json.dumps(account(argv[0]), indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
