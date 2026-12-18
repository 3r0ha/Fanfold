"""Start Fanfold with the project's own private CKB and Fiber processes."""

import json
import os
import re
import signal
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from scripts import fiber_nodes as net

PINS = Path(".local/fanfold-devnet.json")
NODE = ["node", "--env-file=.local/db.env"]


def linux_listener(pid, port):
    """Match the listener inode in this network namespace to the child's FDs."""
    process = Path("/proc") / str(pid)
    target = f"0100007F:{port:04X}"  # 127.0.0.1 in the x86_64 procfs layout
    with (process / "net/tcp").open() as table:
        rows = (line.split() for line in table)
        listeners = [
            row[9] for row in rows
            if len(row) >= 10 and row[3] == "0A" and row[1] == target
        ]
    # Multiple SO_REUSEPORT listeners can route an RPC to another process.
    if len(listeners) != 1 or listeners[0] == "0":
        return False
    for descriptor in (process / "fd").iterdir():
        try:
            if os.readlink(descriptor) == f"socket:[{listeners[0]}]":
                return True
        except FileNotFoundError:
            # A transient descriptor can disappear while the node is starting.
            continue
    return False


def mac_listener(pid, port):
    lines = subprocess.check_output(
        [
            "/usr/sbin/lsof",
            "-nP",
            "-a",
            "-p",
            str(pid),
            f"-iTCP:{port}",
            "-sTCP:LISTEN",
            "-Fn",
        ],
        text=True,
    ).splitlines()
    return [line for line in lines if line.startswith("n")] == [f"n127.0.0.1:{port}"]


def owner(services, index, port):
    """Confirm a loopback listener belongs to our child, not a racing server."""
    services.check()
    pid = services.children[index][1].pid
    listener = linux_listener if sys.platform == "linux" else mac_listener
    if not listener(pid, port):
        raise RuntimeError(f"Cannot confirm our process owns 127.0.0.1:{port}.")
    services.check()


def prior_payments(env):
    # A missing pins file must never silently rebind an old ledger to new nodes.
    probe = """
      import {sql} from './live/server/db.ts';
      try {
        const [table] = await sql`SELECT to_regclass('ff_payments') IS NOT NULL AS present`;
        const used = table.present && (await sql`SELECT 1 FROM ff_payments LIMIT 1`).length;
        process.stdout.write(used ? 'used' : 'empty');
      } finally { await sql.end(); }
    """
    result = subprocess.check_output(
        [*NODE, "--input-type=module", "-e", probe], cwd=net.ROOT, env=env, text=True
    )
    return result != "empty"


def pin_nodes(a, b, genesis, env):
    if not re.fullmatch(r"0x[0-9a-f]{64}", genesis):
        raise RuntimeError("Invalid private chain genesis.")
    for info in (a, b):
        if (
            info["version"] != "0.10.1"
            or info["chain_hash"] != genesis
            or not re.fullmatch(r"0[23][a-f0-9]{64}", info["pubkey"])
        ):
            raise RuntimeError("Expected Fiber 0.10.1 on our private CKB chain.")
    if a["pubkey"] == b["pubkey"]:
        raise RuntimeError("Fanfold requires two different nodes.")
    pins = {
        "network": "local Fiber devnet",
        "chain": genesis,
        "payer": a["pubkey"],
        "recipient": b["pubkey"],
    }
    path = net.ROOT / PINS
    if path.exists() or prior_payments(env):
        source = path if path.exists() else net.ROOT / "live/shared/devnet.json"
        existing = json.loads(source.read_text())
        if not isinstance(existing, dict) or any(
            existing.get(k) != v for k, v in pins.items()
        ):
            raise RuntimeError(
                "These nodes do not match the saved devnet or ledger. "
                "Restore the original chain, nodes and identity file before restarting."
            )
        if path.exists():
            return
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent) as tmp:
        json.dump(pins, tmp, indent=2)
        tmp.flush()
        os.link(tmp.name, path)


def run(services):
    net.preflight(False)
    port = int(os.environ.get("FANFOLD_PORT") or "4320")
    if not 1024 <= port <= 65535 or port in (*net.RPC, *net.P2P, 55439):
        raise RuntimeError("Choose an unused FANFOLD_PORT between 1024 and 65535.")
    with socket.socket() as test:
        test.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            test.bind(("127.0.0.1", port))
        except OSError as err:
            raise RuntimeError(f"Fanfold port {port} is already in use.") from err

    env = dict(
        os.environ,
        FANFOLD_DEVNET_FILE=str(PINS),
        FANFOLD_PORT=str(port),
        FIBER_PAYER_PORT=str(net.RPC[1]),
        FIBER_RECIPIENT_PORT=str(net.RPC[2]),
    )
    for key in ("DATABASE_URL", "POSTGRES_PASSWORD"):
        env.pop(key, None)
    if not (net.ROOT / "node_modules/.bin/vite").is_file():
        subprocess.run(
            ["npm", "ci", "--include=dev", "--no-audit", "--no-fund"],
            cwd=net.ROOT,
            env=env,
            check=True,
        )
    for step in ("live:build", "db"):
        subprocess.run(["npm", "run", step], cwd=net.ROOT, check=True, env=env)

    net.dependencies()
    path = net.network_dir()
    height = net.start_node(services, path, 0)
    owner(services, 0, net.RPC[0])
    if (
        net.rpc(0, "local_node_info")["version"].split()[0] != "0.210.0"
        or net.rpc(0, "get_blockchain_info")["chain"] != "ckb_dev"
    ):
        raise RuntimeError("Expected CKB 0.210.0 with the private ckb_dev spec.")
    genesis = net.rpc(0, "get_block_hash", "0x0")
    for _ in range(max(0, 20 - int(height, 16))):
        net.rpc(0, "generate_block")
    for i in (1, 2):
        net.start_node(services, path, i)
        owner(services, i, net.RPC[i])
    a, b = (net.rpc(i, "node_info") for i in (1, 2))
    services.check()
    pin_nodes(a, b, genesis, env)
    net.connect(services, a, b)

    services.launch("Fanfold", [*NODE, "live/server/index.ts"], env=env)
    url = f"http://127.0.0.1:{port}/"

    def ready():
        with net.HTTP.open(url + "api/room", timeout=3) as res:
            return (
                res.status == 200
                and res.headers.get_content_type() == "application/json"
            )

    services.wait_for("Fanfold server", ready)
    owner(services, 3, port)
    print(
        f"Fanfold ready at {url} • Local test CKB only. Press Ctrl+C to stop.",
        flush=True,
    )
    while True:
        services.check()
        time.sleep(1)


def main():
    os.umask(0o077)
    for event in (signal.SIGTERM, signal.SIGHUP):
        signal.signal(event, net.shutdown)
    try:
        with net.exclusive():
            services = net.Supervisor()
            try:
                run(services)
            finally:
                for event in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
                    signal.signal(event, signal.SIG_IGN)
                services.close()
    except KeyboardInterrupt:
        print("Fanfold stopped. PostgreSQL data is preserved.")
    except (
        OSError,
        ValueError,
        RuntimeError,
        KeyError,
        subprocess.CalledProcessError,
    ) as err:
        sys.exit(f"Fanfold startup failed. {err}")


if __name__ == "__main__":
    main()
