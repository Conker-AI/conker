"""The Claude Code sign-in link and the code its page shows, checked alike in two places.

Settings signs Claude Code in on a server without a browser there (scripts/claude_signin.py):
Claude Code prints a link, the owner opens it anywhere, signs in, and pastes back the code the
page shows. The subscription runtime's relay (services/subscriptions/subscription_runtime.py)
takes only this link from Claude Code's output; the host helper checks it again and sends on
only a code made for it. Standard library only: the runtime image copies this file.
"""

from __future__ import annotations

import hmac
import re
from urllib.parse import parse_qs, urlsplit

SIGN_IN_HOSTS = frozenset(
    {"claude.ai", "claude.com", "console.anthropic.com", "platform.claude.com"}
)
CODE_PAGE = "/oauth/code/callback"
# Claude Code 2.1.354 and later print a short link: one opaque value in place of every parameter.
SHORT_LINK = re.compile(r"https://claude\.ai/oauth/authorize\?z-[A-Za-z0-9_-]{32,128}")
# "code#state": printable ASCII, no spaces, one "#". The state must be the link's own.
CODE = re.compile(r"[\x21\x22\x24-\x7e]{1,512}#([\x21\x22\x24-\x7e]{16,128})")
MAX_LINK = 4096


def _host(url) -> str | None:
    """The host of an https address on the standard port, without user or password."""
    try:
        if url.scheme != "https" or url.port is not None or url.username or url.password:
            return None
    except ValueError:  # a port that is not a number
        return None
    return url.hostname


def sign_in_link(text: str) -> str | None:
    """The link Claude Code prints for signing in from another device, or None.

    Only an authorize link on Anthropic's sign-in hosts whose redirect is Anthropic's own code
    page counts: that page shows the code to paste back. The localhost link Claude Code builds
    for a browser on the same machine (useless on a server) and anything else are never taken.
    The short link shows none of this, so only its exact form on claude.ai counts.
    """
    for candidate in re.findall(r"https://[^\s\x1b\x07]+", text):
        if len(candidate) > MAX_LINK:
            continue
        if SHORT_LINK.fullmatch(candidate):
            return candidate
        url = urlsplit(candidate)
        query = parse_qs(url.query, keep_blank_values=True)
        redirect = urlsplit(query.get("redirect_uri", [""])[0])
        if (
            _host(url) in SIGN_IN_HOSTS
            and url.path.endswith("/oauth/authorize")
            and query.get("response_type") == ["code"]
            and query.get("code_challenge_method") == ["S256"]
            and len(query.get("code_challenge", [])) == 1
            and len(query.get("state", [])) == 1
            and 16 <= len(query["state"][0]) <= 128
            and _host(redirect) in SIGN_IN_HOSTS
            and redirect.path == CODE_PAGE
        ):
            return candidate
    return None


def link_state(link: str) -> str | None:
    """The state a link carries; the code its page shows ends with "#" and this state. None for a
    short link, which does not show it."""
    return parse_qs(urlsplit(link).query).get("state", [None])[0]


def code_matches(code: str, link: str) -> bool:
    """Whether `code` has the pasted code's shape and, where the link shows its state, was made
    for this link. With a short link Claude Code alone makes that second check: it knows the state
    and refuses any other, which ends the sign-in."""
    match = CODE.fullmatch(code) if isinstance(code, str) else None
    if match is None or sign_in_link(link) != link:
        return False
    state = link_state(link)
    return state is None or hmac.compare_digest(match.group(1), state)
