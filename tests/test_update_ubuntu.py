"""conker update --to on the Ubuntu layout, with the host's commands and downloads faked: an update
applies, a failed one is rolled back and the Inbox hears it, an unprovable rollback holds, and a
refusal changes nothing."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from scripts import update_core, update_download, update_ubuntu, update_ubuntu_transport
from scripts.update_core import UpdateCoordinator, UpdateError, UpdateStore
from scripts.update_ubuntu import UbuntuTransport, tell_inbox

PINS = {
    "PI_VERSION": "0.25.0",
    "TOOLGATE_VERSION": "0.16.0",
    "MEMORYGATE_VERSION": "0.9.0",
    "SYSTEMGATE_VERSION": "0.6.0",
    "EMBEDDINGS_VERSION": "0.2.0",
    "NODE_BUILD_IMAGE": "node@sha256:" + "a" * 64,
}


def write_sources(folder: Path, version: str | None) -> None:
    (folder / "dashboard").mkdir(parents=True)
    lines = [f"{key}={value}" for key, value in PINS.items()]
    if version:
        lines.insert(0, f"CONKER_VERSION={version}")
    (folder / "versions.env").write_text("\n".join(lines) + "\n", encoding="utf-8")


class Disk:
    free = 10**12


@pytest.fixture
def deployment(tmp_path, monkeypatch):
    root = tmp_path / "conker-deploy"
    write_sources(root / "sources" / "companion", "0.1.0")
    (root / "state").mkdir()
    (root / "state" / "gateway.env").write_text(
        "GATEWAY_ORIGIN=https://conker.example.test\n", encoding="utf-8"
    )
    compose = {"volumes": {"agent_workspaces": {"driver_opts": {"device": "/srv/workspaces"}}}}
    (root / "compose.json").write_text(json.dumps(compose), encoding="utf-8")
    monkeypatch.setattr(update_ubuntu_transport.shutil, "disk_usage", lambda _path: Disk())
    monkeypatch.setattr(update_ubuntu_transport.time, "sleep", lambda _seconds: None)
    monkeypatch.setenv("CONKER_UPDATE_HEALTH_TIMEOUT", "0")
    monkeypatch.setenv("CONKER_UPDATE_SNAPSHOTS", str(tmp_path / "snapshots"))
    return root


class Host:
    """The commands the updater runs. `answers` decides each version's health check."""

    def __init__(self, root: Path, answers: dict[str, bool], *, snapshot=True, release=None):
        self.root, self.answers, self.snapshot = root, answers, snapshot
        self.release, self.calls, self.fetched = release, [], []

    def running(self) -> str:
        path = self.root / "sources" / "companion" / "versions.env"
        for line in path.read_text(encoding="utf-8").splitlines():
            if line.startswith("CONKER_VERSION="):
                return line.split("=", 1)[1]
        return ""

    def run(self, argv, *, cwd, env, timeout):
        self.calls.append(argv)
        if argv[:2] == ["docker", "run"]:
            mount = next(item for item in argv if item.startswith("type=bind,src="))
            dist = Path(mount.split("src=", 1)[1].split(",dst=", 1)[0]) / "dist"
            dist.mkdir()
            (dist / "index.html").write_text("<!doctype html>", encoding="utf-8")
            return 0
        if "backup" in argv:
            # The update's own snapshot carries the token of the lock this process takes (main),
            # so the backup's "an update is running" check (recovery_snapshot.operation_lock)
            # lets it in.
            assert env["CONKER_UPDATE_LOCK"] == update_core._token()
            if not self.snapshot:
                return 1
            destination = Path(argv[argv.index("--destination") + 1])
            (destination / "snapshot-20261112T090000Z-0a1b2c3d").mkdir()
            return 0
        if argv[-2:] == ["status", "--strict"]:
            assert env["CONKER_LAYOUT"] == "ubuntu" and env["CONKER_DEPLOY_DIR"] == str(self.root)
            return 0 if self.answers.get(self.running(), False) else 1
        if any(item.endswith("prepare.py") for item in argv):
            assert env["CONKER_WORKSPACES_DIR"] == "/srv/workspaces"
            assert argv[-1] == "https://conker.example.test"
        return 0

    def fetch(self, url: str, target: Path) -> None:
        self.fetched.append(url)
        if "/conker/" in url:
            write_sources(target, self.release or url.rsplit("/v", 1)[1])
        else:
            target.mkdir(parents=True)


def update(root: Path, host: Host, version="0.2.0"):
    transport = UbuntuTransport(root, version, run=host.run, fetch=host.fetch, home=root.parent)
    store = UpdateStore(root / "state" / "update")
    return store, UpdateCoordinator(transport, store)


def receipts(root: Path) -> list[dict]:
    folder = root / "state" / "update" / "receipts"
    return [json.loads(path.read_text(encoding="utf-8")) for path in folder.glob("*.json")]


def told(root: Path) -> list[dict]:
    sent = []
    tell_inbox(root, send=lambda _root, _layout, body: sent.append(body))
    return sent


def test_an_update_stages_snapshots_swaps_and_is_reported_applied(deployment):
    host = Host(deployment, {"0.2.0": True})
    assert update(deployment, host)[1].run()["status"] == "applied"
    assert host.running() == "0.2.0"
    assert host.fetched[0].endswith("/conker/tar.gz/refs/tags/v0.2.0")
    assert any(url.endswith("/pi/tar.gz/refs/tags/v0.25.0") for url in host.fetched)
    [old] = (deployment / "recovery").glob("pre-update-*")
    assert "CONKER_VERSION=0.1.0" in (old / "sources/companion/versions.env").read_text()
    order = [" ".join(call) for call in host.calls]
    backup = next(i for i, line in enumerate(order) if " backup " in line)
    build = next(i for i, line in enumerate(order) if "compose" in line and line.endswith("build"))
    assert backup < build  # the snapshot comes before anything running changes
    # No service is built from sources here, and a bare --force-recreate would recreate them all.
    assert not any("--force-recreate" in call for call in host.calls)
    [receipt] = receipts(deployment)
    assert receipt["target"] == "0.2.0"
    assert receipt["protection"] == {
        "snapshot": "snapshot-20261112T090000Z-0a1b2c3d",
        "folder": str(deployment.parent / "snapshots"),  # where it was made, for a rollback
    }
    [body] = told(deployment)
    assert body["running"] == "0.2.0"
    outcomes = [(item["outcome"], item["version"]) for item in body["results"]]
    assert outcomes == [("applied", "0.2.0")]
    assert told(deployment)[0]["results"] == []  # each receipt is reported once


def test_services_in_pis_network_are_removed_before_the_stack_comes_up(deployment):
    compose = json.loads((deployment / "compose.json").read_text(encoding="utf-8"))
    compose["services"] = {
        "pi": {},
        "decisions": {"network_mode": "service:pi"},
        "subscriptions": {"network_mode": "service:pi"},
        "gateway": {"network_mode": "none"},
    }
    (deployment / "compose.json").write_text(json.dumps(compose), encoding="utf-8")
    host = Host(deployment, {"0.2.0": True})
    assert update(deployment, host)[1].run()["status"] == "applied"
    order = [" ".join(call) for call in host.calls]
    remove = next(
        i for i, line in enumerate(order) if line.endswith("rm -sf decisions subscriptions")
    )
    up = next(i for i, line in enumerate(order) if line.endswith("up -d --remove-orphans"))
    assert remove < up


# What prepare.py writes, cut down: data and third-party services run a pinned image, Conker's own
# are built from sources/ (two of them join Pi's network), and SearXNG reads its settings there.
SERVICES = {
    "postgres": {"image": "postgres@sha256:" + "b" * 64, "volumes": ["./state/postgres:/data"]},
    "qdrant": {"image": "qdrant@sha256:" + "c" * 64, "volumes": ["./state/qdrant:/storage"]},
    "searxng": {
        "image": "searxng@sha256:" + "d" * 64,
        "volumes": ["./sources/companion/deploy/searxng/settings.yml:/etc/searxng/settings.yml:ro"],
    },
    "owner-terminal": {
        "image": "terminal@sha256:" + "e" * 64,
        "volumes": [
            {"type": "volume", "source": "terminal_control", "target": "/run/conker-terminal"},
            {"type": "bind", "source": "/srv/workspace", "target": "/workspace"},
        ],
    },
    "pi": {"build": {"context": "./sources/pi"}, "volumes": ["./state/pi:/data"]},
    "toolgate": {"build": {"context": "./sources/toolgate"}},
    "decisions": {"build": {"context": "./sources/decisions"}, "network_mode": "service:pi"},
    "subscriptions": {"build": {"context": "./sources/companion"}, "network_mode": "service:pi"},
}
RECREATE = ["up", "-d", "--force-recreate", "--no-deps"]
ON_SOURCES = ["decisions", "pi", "searxng", "subscriptions", "toolgate"]


class Recreating(Host):
    """Notes which release's sources were in place at each forced recreation."""

    def __init__(self, root: Path, answers: dict[str, bool]):
        super().__init__(root, answers)
        compose = json.loads((root / "compose.json").read_text(encoding="utf-8"))
        compose["services"] = SERVICES
        (root / "compose.json").write_text(json.dumps(compose), encoding="utf-8")
        self.recreated: list[tuple[str, list[str]]] = []

    def run(self, argv, *, cwd, env, timeout):
        if "--force-recreate" in argv:
            self.recreated.append((self.running(), argv[argv.index("up") :]))
        return super().run(argv, cwd=cwd, env=env, timeout=timeout)


def test_an_update_recreates_every_service_on_sources_and_no_data_service(deployment):
    # A release that changes only scripts builds images Compose may not see as changed: the
    # containers would go on running the old, now untagged images (0.6.55, 2026-12-02).
    host = Recreating(deployment, {"0.2.0": True})
    assert update(deployment, host)[1].run()["status"] == "applied"
    assert host.recreated == [("0.2.0", RECREATE + ON_SOURCES)]  # never postgres or qdrant
    order = [" ".join(call) for call in host.calls]
    build = next(i for i, line in enumerate(order) if "compose" in line and line.endswith("build"))
    joiners = next(
        i for i, line in enumerate(order) if line.endswith("rm -sf decisions subscriptions")
    )
    recreate = next(i for i, line in enumerate(order) if "--force-recreate" in line)
    rest = next(i for i, line in enumerate(order) if line.endswith("up -d --remove-orphans"))
    health = next(i for i, line in enumerate(order) if line.endswith("status --strict"))
    # Pi's joiners are gone before Pi is recreated, and come back with it; the health check
    # sees the recreated containers.
    assert build < joiners < recreate < rest < health


def test_a_rollback_recreates_the_services_on_the_sources_from_before(deployment):
    host = Recreating(deployment, {"0.1.0": True, "0.2.0": False})
    with pytest.raises(UpdateError, match="prior release was restored"):
        update(deployment, host)[1].run()
    assert host.recreated == [("0.2.0", RECREATE + ON_SOURCES), ("0.1.0", RECREATE + ON_SOURCES)]
    assert [receipt["status"] for receipt in receipts(deployment)] == ["rolled_back"]


@pytest.mark.parametrize(
    "volume",
    ["./sources/../state/postgres:/data", "./sources-old/x:/x", {"type": "tmpfs"}, 7],
)
def test_only_a_mount_from_sources_makes_a_data_service_recreated(deployment, volume):
    compose = {"services": {"postgres": {"image": "postgres", "volumes": [volume]}}}
    (deployment / "compose.json").write_text(json.dumps(compose), encoding="utf-8")
    assert UbuntuTransport(deployment, "0.2.0")._on_sources() == []


def failing_recreation_on(host: Recreating, version: str, failure) -> None:
    """The forced recreation on `version`'s sources fails with `failure` (an exit code or a cut)."""
    run = host.run

    def recreate(argv, **kwargs):
        if "--force-recreate" in argv and host.running() == version:
            if isinstance(failure, int):
                return failure
            raise failure
        return run(argv, **kwargs)

    host.run = recreate  # type: ignore[method-assign]


def test_a_failed_recreation_rolls_back(deployment):
    host = Recreating(deployment, {"0.1.0": True, "0.2.0": True})
    failing_recreation_on(host, "0.2.0", 1)
    with pytest.raises(UpdateError, match="prior release was restored"):
        update(deployment, host)[1].run()
    assert host.running() == "0.1.0"
    assert host.recreated == [("0.1.0", RECREATE + ON_SOURCES)]
    [receipt] = receipts(deployment)
    assert receipt["reason"] == "candidate failed: recreating the containers of Conker 0.2.0 failed"


def test_an_update_cut_off_while_recreating_is_recovered_onto_the_old_containers(deployment):
    class Cut(BaseException):  # a power cut: nothing after it runs, the saved phase stays
        pass

    host = Recreating(deployment, {"0.1.0": True})
    failing_recreation_on(host, "0.2.0", Cut())
    with pytest.raises(Cut):
        update(deployment, host)[1].run()

    def transport(root, target):
        return UbuntuTransport(root, target, run=host.run, fetch=host.fetch, home=root.parent)

    assert "back on the version it had" in update_ubuntu.recover(deployment, transport)
    assert host.running() == "0.1.0"
    assert host.recreated == [("0.1.0", RECREATE + ON_SOURCES)]


def test_a_failed_health_check_rolls_back_and_the_inbox_hears_why(deployment):
    host = Host(deployment, {"0.1.0": True, "0.2.0": False})
    with pytest.raises(UpdateError, match="prior release was restored"):
        update(deployment, host)[1].run()
    assert host.running() == "0.1.0"
    assert len(list((deployment / "recovery").glob("failed-update-*"))) == 1
    [body] = told(deployment)
    [result] = body["results"]
    assert result["outcome"] == "rolled_back" and result["version"] == "0.2.0"
    assert result["reason"] == "candidate failed: Conker 0.2.0 did not answer its health checks"
    assert body["running"] == "0.1.0"


def test_a_rollback_that_cannot_be_proven_holds_and_says_so(deployment):
    host = Host(deployment, {})
    store, coordinator = update(deployment, host)
    with pytest.raises(UpdateError, match="Update held"):
        coordinator.run()
    assert store.hold_path.exists()
    [result] = told(deployment)[0]["results"]
    assert result["outcome"] == "held"
    host.answers["0.1.0"] = True
    with pytest.raises(UpdateError, match="held"):  # nothing runs again until the hold is resolved
        update(deployment, host)[1].run()


@pytest.mark.parametrize("version", ["0.1.0", "0.0.9"])
def test_a_release_that_is_not_newer_changes_nothing(deployment, version):
    host = Host(deployment, {})
    with pytest.raises(UpdateError, match="stopped before apply"):
        update(deployment, host, version)[1].run()
    assert host.fetched == [] and host.calls == [] and host.running() == "0.1.0"
    [result] = told(deployment)[0]["results"]
    assert result["outcome"] == "failed" and "is not newer" in result["reason"]


def test_a_release_that_names_another_version_is_refused_and_unstaged(deployment):
    host = Host(deployment, {}, release="0.3.0")
    with pytest.raises(UpdateError, match="stopped before apply"):
        update(deployment, host)[1].run()
    assert not list(deployment.glob("staging-*")) and host.running() == "0.1.0"


def test_a_failed_snapshot_stops_the_update_before_anything_changes(deployment):
    host = Host(deployment, {"0.2.0": True}, snapshot=False)
    with pytest.raises(UpdateError, match="stopped before apply"):
        update(deployment, host)[1].run()
    assert host.running() == "0.1.0"
    assert not any("compose" in call for call in host.calls)
    [result] = told(deployment)[0]["results"]
    assert result["reason"] == "preflight failed: the snapshot before the update failed"


def test_a_held_recovery_or_backup_refuses_the_update(deployment):
    (deployment / ".conker-backup.lock").write_text("1", encoding="utf-8")
    host = Host(deployment, {})
    with pytest.raises(UpdateError, match="stopped before apply"):
        update(deployment, host)[1].run()
    assert host.fetched == []


def test_an_update_names_an_exact_release():
    with pytest.raises(UpdateError):
        UbuntuTransport(Path("."), "main")


def archive(*members: tuple[str, bytes]) -> bytes:
    import io
    import tarfile

    raw = io.BytesIO()
    with tarfile.open(fileobj=raw, mode="w:gz") as bundle:
        for name, data in members:
            info = tarfile.TarInfo(name)
            info.size = len(data)
            bundle.addfile(info, io.BytesIO(data))
    return raw.getvalue()


def serve(monkeypatch, body: bytes) -> None:
    import io

    class Opener:
        def open(self, _request, timeout):
            return io.BytesIO(body)

    monkeypatch.setattr(update_download, "build_opener", lambda *_handlers: Opener())


def test_a_release_archive_unpacks_without_its_top_folder(tmp_path, monkeypatch):
    serve(monkeypatch, archive(("conker-0.2.0/versions.env", b"CONKER_VERSION=0.2.0\n")))
    update_ubuntu_transport.download("https://codeload.github.com/x", tmp_path / "out")
    assert (tmp_path / "out" / "versions.env").read_text() == "CONKER_VERSION=0.2.0\n"


def test_an_archive_that_unpacks_too_large_is_refused_before_writing(tmp_path, monkeypatch):
    serve(monkeypatch, archive(("conker-0.2.0/a", b"x" * 64), ("conker-0.2.0/b", b"y" * 64)))
    monkeypatch.setattr(update_download, "MAX_UNPACKED", 100)
    with pytest.raises(UpdateError, match="unpacks to more"):
        update_ubuntu_transport.download("https://codeload.github.com/x", tmp_path / "out")
    assert not (tmp_path / "out").exists()


ARABIC_INDIC_1_2_3 = ".".join(
    chr(0x0660 + digit) for digit in (1, 2, 3)
)  # a \d pattern would take these


@pytest.mark.parametrize("version", [ARABIC_INDIC_1_2_3, "0.2.0" + chr(10)])
def test_only_ascii_release_numbers_are_accepted(version):
    with pytest.raises(UpdateError):
        UbuntuTransport(Path("."), version)


COMMIT = "0123456789abcdef0123456789abcdef01234567"
MODULE = "f" * 40
FOLDERS = {"pi": "PI", "toolgate": "TOOLGATE", "memorygate": "MEMORYGATE"}
FOLDERS.update(systemgate="SYSTEMGATE", embeddings="EMBEDDINGS")
# What the offer names for each module (scripts/update_check.py offer_arguments).
OFFERED = ",".join(f"{name}={PINS[key + '_VERSION']}@{MODULE}" for name, key in FOLDERS.items())


def offered_transport(deployment, host, modules=OFFERED):
    return UbuntuTransport(
        deployment,
        "0.2.0",
        commit=COMMIT,
        modules=modules,
        run=host.run,
        fetch=host.fetch,
        home=deployment.parent,
    )


def test_the_offered_release_and_its_modules_are_fetched_by_their_commits(deployment):
    host = Host(deployment, {"0.2.0": True}, release="0.2.0")
    store = UpdateStore(deployment / "state" / "update")

    assert (
        UpdateCoordinator(offered_transport(deployment, host), store).run()["status"] == "applied"
    )

    codeload = "https://codeload.github.com/Conker-AI/"
    assert host.fetched == [f"{codeload}conker/tar.gz/{COMMIT}"] + [
        f"{codeload}{name}/tar.gz/{MODULE}" for name in FOLDERS
    ]  # no tag is read, so a tag moved after the offer changes nothing


def test_an_offer_naming_another_module_version_than_the_release_pins_is_refused(deployment):
    host = Host(deployment, {"0.2.0": True}, release="0.2.0")
    modules = OFFERED.replace("pi=0.25.0@", "pi=0.24.0@")
    store = UpdateStore(deployment / "state" / "update")

    with pytest.raises(
        UpdateError, match=r"the offer named pi 0\.24\.0, the release pins 0\.25\.0"
    ):
        UpdateCoordinator(offered_transport(deployment, host, modules), store).run()

    assert [receipt["status"] for receipt in receipts(deployment)] == ["failed_before_apply"]
    assert host.running() == "0.1.0"
    assert not list(deployment.glob("staging-*"))  # what was staged is gone


@pytest.mark.parametrize(
    "modules",
    [
        OFFERED.rsplit(",", 1)[0],  # embeddings missing
        OFFERED + f",pi=0.25.0@{MODULE}",  # pi twice
        OFFERED.replace("pi=", "pie="),
        OFFERED.replace("pi=0.25.0@", "pi=0.25@"),
        OFFERED.replace(f"pi=0.25.0@{MODULE}", "pi=0.25.0@main"),
        OFFERED.replace(f"pi=0.25.0@{MODULE}", "pi=0.25.0"),
        "",
    ],
)
def test_each_module_is_named_once_by_version_and_commit(modules):
    with pytest.raises(UpdateError, match="name"):
        UbuntuTransport(Path("."), "0.2.0", commit=COMMIT, modules=modules)


@pytest.mark.parametrize("pins", [{"commit": COMMIT}, {"modules": OFFERED}])
def test_a_release_commit_goes_together_with_its_module_commits(pins):
    with pytest.raises(UpdateError, match="together"):
        UbuntuTransport(Path("."), "0.2.0", **pins)


@pytest.mark.parametrize("commit", ["main", COMMIT[:39], COMMIT.upper(), COMMIT + "0"])
def test_a_commit_is_forty_hex_digits(commit):
    with pytest.raises(UpdateError, match="40 hex"):
        UbuntuTransport(Path("."), "0.2.0", commit=commit, modules=OFFERED)


def test_the_command_hands_the_commits_to_the_update(tmp_path, monkeypatch):
    made = []

    class Stop(BaseException):  # main() turns any Exception into a refusal
        pass

    def transport(root, version, *, commit=None, modules=None):
        made.append((version, commit, modules))
        raise Stop

    monkeypatch.setattr(update_ubuntu, "UbuntuTransport", transport)
    monkeypatch.setattr(update_ubuntu, "tell_inbox", lambda _root: None)
    arguments = ["--root", str(tmp_path), "--to", "0.2.0", "--commit", COMMIT]
    with pytest.raises(Stop):
        update_ubuntu.main([*arguments, "--modules", OFFERED])
    assert made == [("0.2.0", COMMIT, OFFERED)]


@pytest.mark.parametrize(
    "arguments",
    [
        ["--recover", "--commit", COMMIT, "--modules", OFFERED],
        ["--to", "0.2.0", "--commit", COMMIT],
        ["--to", "0.2.0", "--modules", OFFERED],
    ],
)
def test_the_commits_go_together_and_only_with_to(tmp_path, arguments):
    with pytest.raises(SystemExit):
        update_ubuntu.main(["--root", str(tmp_path), *arguments])
