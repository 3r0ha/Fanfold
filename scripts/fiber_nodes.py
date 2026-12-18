"""Shared native CKB and Fiber devnet setup for the local launchers."""

import fcntl
import hashlib
import json
import os
import platform
import re
import secrets
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from contextlib import contextmanager
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
HOME = ROOT / ".local"
TESTS = HOME / "fiber-0.10.1/tests"
RPC = (18114, 18221, 18222)
P2P = (18115, 18321, 18322)
SERVICES = ("CKB", "Fiber payer", "Fiber receiver")
HTTP = urllib.request.build_opener(urllib.request.ProxyHandler({}))

# File names and SHA-256 digests from the corresponding GitHub Releases.
RELEASES = {
    ("Darwin", "arm64"): (
        "fnn_v0.10.1-aarch64-darwin-portable.tar.gz",
        "8562ae74db9182412f1bc5032f490a061b63aae22d9ce9038d0bfed340f518c8",
        "ckb_v0.210.0_aarch64-apple-darwin-portable.zip",
        "80477890543aa4425666dfe4f74022d4c8237cb9767052fef68e7a7e6b811ef2",
    ),
    ("Linux", "x86_64"): (
        "fnn_v0.10.1-x86_64-linux-portable.tar.gz",
        "a60206ba5f7056ba939cb889c9468f9892f9279c4e735ff3cdd555a692586bd7",
        "ckb_v0.210.0_x86_64-unknown-linux-gnu-portable.tar.gz",
        "f7ea14476229883153eaef2f96aa3ae9e67c6f7254fe642aa06014cc6333d017",
    ),
}


def release_files():
    system = (platform.system(), platform.machine())
    if system not in RELEASES:
        raise RuntimeError(
            "The bundled devnet supports macOS on Apple Silicon and Linux x86_64."
        )
    return RELEASES[system]


def install(name, url, digest, member):
    """Check release bytes before exposing the executable or devnet fixtures."""
    archive = HOME / name
    target = HOME / member
    if target.exists():
        return
    with tempfile.TemporaryDirectory(dir=HOME) as tmp:
        if not archive.is_file():
            download = Path(tmp) / name
            subprocess.run(
                [
                    "curl",
                    "-fSL",
                    "--retry",
                    "3",
                    "--connect-timeout",
                    "15",
                    "--max-time",
                    "180",
                    "-o",
                    download,
                    url,
                ],
                check=True,
            )
            if hashlib.sha256(download.read_bytes()).hexdigest() != digest:
                raise RuntimeError(f"Unexpected SHA-256 for {url}")
            download.replace(archive)
        elif hashlib.sha256(archive.read_bytes()).hexdigest() != digest:
            raise RuntimeError(
                f"Invalid cached file {archive}. Move it aside and retry."
            )
        command = (
            ["unzip", "-q", archive, member]
            if name.endswith(".zip")
            else ["tar", "-xzf", archive, member]
        )
        subprocess.run(command, cwd=tmp, check=True)
        target.parent.mkdir(parents=True, exist_ok=True)
        (Path(tmp) / member).rename(target)


def dependencies():
    fnn, fnn_hash, archive, ckb_hash = release_files()
    install(
        fnn,
        f"https://github.com/nervosnetwork/fiber/releases/download/v0.10.1/{fnn}",
        fnn_hash,
        "fnn",
    )
    if not (HOME / "ckb").exists():
        ckb = archive.removesuffix(".tar.gz").removesuffix(".zip") + "/ckb"
        install(
            archive,
            f"https://github.com/nervosnetwork/ckb/releases/download/v0.210.0/{archive}",
            ckb_hash,
            ckb,
        )
        if not (HOME / "ckb").is_symlink():
            (HOME / "ckb").symlink_to(ckb)
    install(
        "fiber.tar.gz",
        "https://codeload.github.com/nervosnetwork/fiber/tar.gz/refs/tags/v0.10.1",
        "47cfe7eb7afa57244608c92bc585a4e9411495f8d8ad102163ce79ce952d2e27",
        "fiber-0.10.1/tests",
    )


def node_config(i, final):
    return f"""fiber:
  chain: {json.dumps(str(final / "chain/specs/dev.toml"))}
  listening_addr: /ip4/127.0.0.1/tcp/{P2P[i]}
  announce_listening_addr: true
  announce_private_addr: true
  auto_announce_node: true
  gossip_network_maintenance_interval_ms: 1000
  gossip_store_maintenance_interval_ms: 1000
rpc:
  listening_addr: 127.0.0.1:{RPC[i]}
  enabled_modules: [channel, payment, graph, info, invoice, peer]
ckb:
  rpc_url: http://127.0.0.1:{RPC[0]}
  tx_tracing_polling_interval_ms: 300
services: [fiber, rpc, ckb]
"""


def create_node(base, i, final):
    base.mkdir()
    (base / "ckb").mkdir()
    (base / "config.yml").write_text(node_config(i, final))
    key = secrets.token_hex(32)
    pub = subprocess.check_output(
        [
            "node",
            "-e",
            """
        const k = require('node:crypto').createECDH('secp256k1');
        k.setPrivateKey(require('node:fs').readFileSync(0,'utf8'),'hex');
        process.stdout.write(k.getPublicKey(null,'compressed'));
        """,
        ],
        input=key.encode(),
    )
    (base / "ckb/key").write_text(key + "\n")
    return (
        "0x"
        + hashlib.blake2b(pub, digest_size=32, person=b"ckb-default-hash").hexdigest()[
            :40
        ]
    )


def prepare(staging, final):
    # CKB and both Fiber nodes must reference the very same genesis and contracts.
    spec = (
        (TESTS / "nodes/deployer/dev.toml")
        .read_text()
        .replace(
            "../../deploy/contracts", json.dumps(str(TESTS / "deploy/contracts"))[1:-1]
        )
    )
    if spec.count("[params]") != 1:
        raise RuntimeError("Unrecognised Fiber genesis template")
    for i in (1, 2):
        lock = create_node(staging / f"node{i}", i, final)
        spec = spec.replace(
            "[params]",
            f'''[[genesis.issued_cells]]
capacity = 100000000000000
lock.code_hash = "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8"
lock.args = "{lock}"
lock.hash_type = "type"

[params]''',
        )
    chain = staging / "chain"
    subprocess.run(
        [
            HOME / "ckb",
            "init",
            "-C",
            chain,
            "--chain",
            "dev",
            "--rpc-port",
            str(RPC[0]),
            "--p2p-port",
            str(P2P[0]),
            "--ba-arg",
            lock,
        ],
        check=True,
    )
    (chain / "specs/dev.toml").write_text(spec)
    cfg = chain / "ckb.toml"
    content, count = re.subn(
        r"^modules = \[(.*)\]$",
        lambda m: (
            "modules = ["
            + m[1]
            + "".join(
                ', "' + k + '"' for k in ("Indexer", "IntegrationTest") if k not in m[1]
            )
            + "]"
        ),
        cfg.read_text().replace("0.0.0.0", "127.0.0.1"),
        flags=re.MULTILINE,
    )
    if count != 1:
        raise RuntimeError("Unrecognised CKB configuration template")
    cfg.write_text(content)
    (chain / "password").write_text(secrets.token_hex(24))


def network_dir(*, home=None, setup=None):
    home = HOME if home is None else home
    setup = prepare if setup is None else setup
    # Keep the existing .local/chain layout intact. On a first launch publish
    # all three directories together so interrupted setup cannot rotate keys.
    legacy = any((home / name).exists() for name in ("chain", "node1", "node2"))
    path = home if legacy else home / "devnet"
    if not path.exists():
        with tempfile.TemporaryDirectory(dir=home) as tmp:
            setup(Path(tmp), path)
            Path(tmp).rename(path)
    for name in (
        "chain/ckb.toml",
        "chain/specs/dev.toml",
        "chain/password",
        "node1/ckb/key",
        "node1/config.yml",
        "node2/ckb/key",
        "node2/config.yml",
    ):
        file = path / name
        if not file.is_file() or file.stat().st_size == 0:
            raise RuntimeError(
                f"Existing devnet is missing {file}. Restore it to resume."
            )
    return path


def rpc(i, method, *params):
    req = urllib.request.Request(
        f"http://127.0.0.1:{RPC[i]}",
        json.dumps(
            {"id": 1, "jsonrpc": "2.0", "method": method, "params": params}
        ).encode(),
        {"Content-Type": "application/json"},
    )
    with HTTP.open(req, timeout=5) as res:
        data = json.load(res)
    if "error" in data:
        raise RuntimeError(f"{SERVICES[i]} {method}: {data['error']['message']}")
    return data["result"]


class Supervisor:
    def __init__(self):
        self.children = []

    def launch(self, label, command, **kwargs):
        # Only the supervisor handles terminal interrupts. Shut down the API
        # and payment worker before their RPC dependencies.
        child = subprocess.Popen(command, cwd=ROOT, start_new_session=True, **kwargs)
        self.children.append((label, child))

    def check(self):
        for label, child in self.children:
            if child.poll() is not None:
                raise RuntimeError(f"{label} exited unexpectedly ({child.returncode})")

    def wait_for(self, label, probe, timeout=45):
        deadline = time.monotonic() + timeout
        last_error = None
        while time.monotonic() < deadline:
            self.check()
            try:
                result = probe()
                if result:
                    return result
            except (OSError, json.JSONDecodeError) as err:
                last_error = err
            time.sleep(0.3)
        detail = f" ({last_error})" if last_error else ""
        raise TimeoutError(f"{label} did not become ready in {timeout}s{detail}")

    def close(self):
        for label, child in reversed(self.children):
            if child.poll() is not None:
                continue
            child.terminate()
            try:
                child.wait(12)
            except subprocess.TimeoutExpired:
                print(f"{label} did not exit after 12s. Stopping it.", file=sys.stderr)
                child.kill()
                child.wait()


def start_node(services, path, i, *, call=None):
    call = rpc if call is None else call
    env = {**os.environ, "RUST_LOG": "info"}
    if i == 0:
        command = [HOME / "ckb", "run", "-C", path / "chain", "--indexer"]
    else:
        command = [HOME / "fnn", "-d", path / f"node{i}"]
        env["FIBER_SECRET_KEY_PASSWORD"] = (path / "chain/password").read_text()
    log = HOME / f"service{i}.log"
    label = f"{SERVICES[i]} ({log.relative_to(ROOT)})"
    with log.open("ab") as out:
        services.launch(label, command, stdout=out, stderr=out, env=env)
    return services.wait_for(
        label, lambda: call(i, "node_info" if i else "get_tip_block_number")
    )


def connect(services, a, b, *, call=None):
    call = rpc if call is None else call
    if a["chain_hash"] != b["chain_hash"]:
        raise RuntimeError("Fiber nodes disagree about the CKB network")

    def linked():
        return any(p["pubkey"] == b["pubkey"] for p in call(1, "list_peers")["peers"])

    if not linked():
        try:
            call(1, "connect_peer", {"address": b["addresses"][0]})
        except RuntimeError:
            if not linked():
                raise
    services.wait_for("Fiber peer connection", linked, 15)

    def channels(i, peer):
        return call(i, "list_channels", {"pubkey": peer["pubkey"]})["channels"]

    def open_if_missing():
        if channels(1, b) or channels(2, a):
            return True
        try:
            call(
                1,
                "open_channel",
                {
                    "pubkey": b["pubkey"],
                    "funding_amount": hex(10000 * 10**8),
                    "public": True,
                },
            )
        except (OSError, json.JSONDecodeError) as err:
            raise RuntimeError(
                "Unconfirmed open_channel response. Inspect .local/service1.log before restarting."
            ) from err
        except RuntimeError as err:
            # list_peers can report a TCP session before Fiber exchanges features.
            # Only retry this explicit rejection, never a lost funding response.
            if "waiting for peer to send Init message" in str(err):
                return False
            raise
        return True

    services.wait_for("Fiber handshake", open_if_missing, 15)

    def ready_ids(i, peer):
        return {
            ch["channel_id"]
            for ch in channels(i, peer)
            if ch["state"]["state_name"] == "ChannelReady"
        }

    def shared_channel():
        common = ready_ids(1, b) & ready_ids(2, a)
        if common:
            return min(common)
        call(0, "generate_block")

    channel = services.wait_for(
        "Fiber channel (see .local/service1.log and service2.log)", shared_channel, 60
    )
    print(f"Fiber channel ready {channel}", flush=True)


def preflight(extra_port=False):
    """Check all node ports and optionally a launcher's own HTTP port."""
    release_files()
    version = subprocess.check_output(
        ["node", "-p", "process.versions.node"], text=True
    )
    if tuple(map(int, version.strip().split(".")[:2])) < (22, 18):
        raise RuntimeError("Use Node.js 24+ or Node.js 22.18+")
    ports = [*RPC, *P2P]
    if extra_port is not False:
        ports.append(int(extra_port))
    for port in ports:
        if not 0 < port < 65536 or ports.count(port) > 1:
            raise RuntimeError(f"Invalid or duplicate port {port}")
        with socket.socket() as test:
            test.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                test.bind(("127.0.0.1", port))
            except OSError as err:
                raise RuntimeError(
                    f"Cannot bind 127.0.0.1:{port} ({err}). Check for an existing demo."
                ) from err
    return ports[-1] if extra_port is not False else None


@contextmanager
def exclusive(*, home=None):
    home = HOME if home is None else home
    home.mkdir(exist_ok=True)
    with (home / "devnet.lock").open("a+") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as err:
            raise RuntimeError(
                "A demo or devnet is already running in this directory."
            ) from err
        yield


def shutdown(*_):
    raise KeyboardInterrupt
