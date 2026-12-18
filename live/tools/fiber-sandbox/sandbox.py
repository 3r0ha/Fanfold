"""Private CKB/FNN pair. Only a narrow receiver interface leaves this namespace."""

import getpass
import json
import os
import re
import signal
import socket
import socketserver
import subprocess
import sys
import tempfile
from http.client import HTTPException
from pathlib import Path

from scripts import fiber_nodes as net

STATE = Path("/state")
HANDOFF = Path("/run/fiber")
SOCKET = HANDOFF / "receiver.sock"
PINS = HANDOFF / "devnet.json"
SHANNONS = 100_000_000
HASH = re.compile(r"0x[0-9a-f]{64}")
PUBKEY = re.compile(r"0[23][0-9a-f]{64}")


class SandboxError(Exception):
    """Fixed diagnostic strings only. Never include a driver exception."""


RPC_ERRORS = (OSError, RuntimeError, HTTPException, LookupError, TypeError, ValueError)


def require(ok, detail):
    if not ok:
        raise SandboxError(detail)


def amount_of(value):
    require(
        isinstance(value, str) and re.fullmatch(r"0x[0-9a-f]{1,10}", value), "amount"
    )
    amount, remainder = divmod(int(value, 16), SHANNONS)
    require(not remainder and 1 <= amount <= 100, "amount")
    return amount


def receiver_request(request):
    """Match the exact shapes emitted by live/server/fiber.ts and pay.ts."""
    require(
        isinstance(request, dict)
        and request.keys() == {"jsonrpc", "id", "method", "params"},
        "envelope",
    )
    require(request["jsonrpc"] == "2.0" and request["id"] == 1, "protocol")
    method, params = request["method"], request["params"]
    if method == "node_info":
        require(params == [], "node info")
        return method, params
    require(
        isinstance(params, list) and len(params) == 1 and isinstance(params[0], dict),
        "params",
    )
    entry = params[0]
    require(HASH.fullmatch(entry["payment_hash"]), "hash")
    if method == "new_invoice":
        amount_of(entry["amount"])
        require(
            entry
            == {
                "payment_hash": entry["payment_hash"],
                "amount": entry["amount"],
                "description": "Fanfold",
                "currency": "Fibd",
                "hash_algorithm": "sha256",
                "expiry": "0xe10",
            },
            "invoice",
        )
    elif method == "settle_invoice":
        require(
            entry.keys() == {"payment_hash", "payment_preimage"}
            and HASH.fullmatch(entry["payment_preimage"]),
            "settlement",
        )
    else:
        require(
            method in ("get_invoice", "cancel_invoice")
            and entry.keys() == {"payment_hash"},
            "method",
        )
    return method, params


def receiver_call(request):
    method, params = receiver_request(request)
    envelope = {"jsonrpc": "2.0", "id": 1}
    try:
        # Fixed receiver. Never accept a destination from the other process.
        result = net.rpc(2, method, *params)
    except RuntimeError as err:
        # Only an explicit absence permits the worker to issue an invoice.
        if (
            method != "get_invoice"
            or str(err) != f"{net.SERVICES[2]} get_invoice: invoice not found"
        ):
            raise
        return {**envelope, "error": {"code": -1, "message": "invoice not found"}}
    if method == "node_info":
        result = {k: result[k] for k in ("chain_hash", "pubkey", "version")}
    elif method in ("get_invoice", "new_invoice"):
        result = {
            k: result[k]
            for k in ("invoice_address", "invoice", "status")
            if k in result
        }
    else:
        result = {}
    return {**envelope, "result": result}


class Receiver(socketserver.StreamRequestHandler):
    def handle(self):
        self.connection.settimeout(3)
        try:
            line = self.rfile.readline(4097)
            require(len(line) <= 4096 and line.endswith(b"\n"), "size")
            reply = receiver_call(json.loads(line))
            self.wfile.write(json.dumps(reply).encode())
        except (*RPC_ERRORS, SandboxError):
            # Close without forwarding any raw JSON-RPC error or payload.
            return


def identities():
    require(net.rpc(0, "get_blockchain_info")["chain"] == "ckb_dev", "chain")
    require(net.rpc(0, "local_node_info")["version"].split()[0] == "0.210.0", "CKB")
    genesis = net.rpc(0, "get_block_hash", "0x0")
    require(HASH.fullmatch(genesis), "genesis")
    payer, receiver = (net.rpc(i, "node_info") for i in (1, 2))
    for node in (payer, receiver):
        require(
            node["version"] == "0.10.1"
            and node["chain_hash"] == genesis
            and PUBKEY.fullmatch(node["pubkey"]),
            "FNN",
        )
    require(payer["pubkey"] != receiver["pubkey"], "same node")
    return (
        {
            "network": "local Fiber devnet",
            "chain": genesis,
            "payer": payer["pubkey"],
            "recipient": receiver["pubkey"],
        },
        payer,
        receiver,
    )


def save_once(path, pins):
    if path.exists():
        require(json.loads(path.read_text()) == pins, "changed pins")
        return
    with tempfile.NamedTemporaryFile("w", dir=path.parent) as tmp:
        json.dump(pins, tmp)
        tmp.flush()
        os.fsync(tmp.fileno())
        os.link(tmp.name, path)


def verify():
    pins, _, _ = identities()
    require(
        pins
        == json.loads(PINS.read_text())
        == json.loads((STATE / "pins.json").read_text()),
        "changed devnet",
    )
    channel_ids = []
    for node, peer in [(1, "recipient"), (2, "payer")]:
        channels = net.rpc(node, "list_channels", {"pubkey": pins[peer]})["channels"]
        channel_ids.append(
            {
                ch["channel_id"]
                for ch in channels
                if ch["state"]["state_name"] == "ChannelReady"
                and ch.get("enabled", True)
                and not ch.get("funding_udt_type_script")
            }
        )
    require(channel_ids[0] & channel_ids[1], "no ready native channel")
    with socket.socket(socket.AF_UNIX) as probe:
        probe.settimeout(6)
        probe.connect(str(SOCKET))
        probe.sendall(b'{"jsonrpc":"2.0","id":1,"method":"node_info","params":[]}\n')
        info = json.loads(probe.makefile("rb").readline(4096))["result"]
        require(
            info["pubkey"] == pins["recipient"] and info["chain_hash"] == pins["chain"],
            "wrong handoff",
        )
    return pins


def serve(services):
    print("Checking the isolated CKB and Fiber runtime.")
    net.preflight(False)
    SOCKET.unlink(missing_ok=True)
    if PINS.exists() or (STATE / "pins.json").exists():
        require(
            (STATE / "devnet").is_dir() and (STATE / "pins.json").is_file(),
            "missing state",
        )
    path = net.network_dir(home=STATE)
    print("Starting the private chain.")
    height = net.start_node(services, path, 0)
    require(net.rpc(0, "get_blockchain_info")["chain"] == "ckb_dev", "chain")
    for _ in range(max(0, 20 - int(height, 16))):
        net.rpc(0, "generate_block")
    print("Checking FNN versions, identities and genesis.")
    for i in (1, 2):
        net.start_node(services, path, i)
    pins, a, b = identities()
    save_once(STATE / "pins.json", pins)
    if PINS.exists():
        save_once(PINS, pins)
    print("Waiting for the local channel.")
    net.connect(services, a, b)
    save_once(PINS, pins)

    with socketserver.UnixStreamServer(str(SOCKET), Receiver) as server:
        server.timeout = 1
        print("Ready. The app can access receiver invoices only.")
        while True:
            services.check()
            server.handle_request()


def inspect_invoice(address):
    verify()
    require(re.fullmatch(r"fibd[a-z0-9]{10,4096}", address), "devnet invoice")
    decoded = net.rpc(1, "parse_invoice", {"invoice": address})["invoice"]
    payment_hash = decoded["data"]["payment_hash"]
    require(HASH.fullmatch(payment_hash), "hash")
    bill = net.rpc(2, "get_invoice", {"payment_hash": payment_hash})
    require(
        bill["status"] == "Open" and bill["invoice_address"] == address,
        "unexpected invoice",
    )
    require(
        decoded["currency"] == "Fibd" and decoded == bill["invoice"], "invoice mismatch"
    )
    attrs = decoded["data"]["attrs"]
    require(not any("udt_script" in attr for attr in attrs), "asset")
    require(
        any(attr.get("hash_algorithm") == "sha256" for attr in attrs), "hash algorithm"
    )
    return payment_hash, amount_of(decoded["amount"])


def pay():
    # Console access only. No listener, command-line argument or automatic
    # retry can authorize the sender. A lost RPC response is inconclusive.
    require(sys.stdin.isatty() and sys.stderr.isatty(), "interactive terminal")
    address = getpass.getpass("Paste the open sandbox invoice (hidden): ").strip()
    payment_hash, amount = inspect_invoice(address)
    print(f"Recipient: this private sandbox. Hash: {payment_hash}")
    confirm = f"PAY {amount}"
    if input(f"Hold {amount} test CKB? Type {confirm} to approve: ") != confirm:
        print("Aborted.")
        return
    require(inspect_invoice(address) == (payment_hash, amount), "changed invoice")
    # Persist the attempt before sending. Even simultaneous consoles cannot
    # dispatch the same invoice twice after a timeout or interrupted session.
    attempts = STATE / "attempts"
    attempts.mkdir(exist_ok=True)
    try:
        with (attempts / payment_hash).open("x") as marker:
            marker.write("submitted\n")
            marker.flush()
            os.fsync(marker.fileno())
    except FileExistsError:
        raise SandboxError(
            "A send was already attempted. Check the original receipt."
        ) from None
    print(
        "Sending once. If interrupted, inspect the receipt before any further action."
    )
    result = net.rpc(1, "send_payment", {"invoice": address, "timeout": "0xe10"})
    require(result["payment_hash"] == payment_hash, "payment mismatch")
    print("Sent. Check the sponsor receipt for the hold and final outcome.")


def main():
    os.umask(0o077)
    require({name for _, name in socket.if_nameindex()} == {"lo"}, "network isolation")
    if sys.argv[1:] == ["check"]:
        pins = verify()
        print(f"CKB devnet {pins['chain']} · Fiber 0.10.1 · receiver ready")
    elif sys.argv[1:] == ["pay"]:
        pay()
    elif sys.argv[1:] == ["serve"]:
        signal.signal(signal.SIGTERM, net.shutdown)
        with net.exclusive(home=STATE):
            services = net.Supervisor()
            try:
                serve(services)
            finally:
                SOCKET.unlink(missing_ok=True)
                services.close()
    else:
        raise SystemExit("Use serve, check or pay.")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    except SandboxError as error:
        print("Sandbox check failed:", error, file=sys.stderr)
        raise SystemExit(1)
    except (*RPC_ERRORS, subprocess.SubprocessError, EOFError) as error:
        # Raw service errors can contain invoice data or private material.
        print("Sandbox stopped.", type(error).__name__, file=sys.stderr)
        raise SystemExit(1)
