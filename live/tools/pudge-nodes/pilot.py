"""One supervised private channel on public CKB Pudge, using local Docker only."""

import getpass
import ipaddress
import json
import os
import re
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
PUDGE = "0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606"
HASH = re.compile(r"0x[0-9a-f]{64}")
NODE = re.compile(r"0[23][a-f0-9]{64}")
CKB = 100_000_000
ROLES = ("payer", "receiver")


class Stop(Exception):
    pass


def require(condition, message):
    if not condition:
        raise Stop(message)


def local_rpc(method, params):
    # Inside a node container. No service is published on the host.
    require(
        method
        in {
            "node_info",
            "list_peers",
            "connect_peer",
            "list_channels",
            "open_channel",
            "accept_channel",
            "get_invoice",
            "parse_invoice",
            "send_payment",
            "get_payment",
        },
        "Unsupported RPC",
    )
    if method == "connect_peer":
        ip = ipaddress.IPv4Address(socket.gethostbyname("receiver"))
        require(ip.is_private and not ip.is_loopback, "Unexpected receiver address")
        params = [{"address": f"/ip4/{ip}/tcp/8228", "save": False}]
    request = urllib.request.Request(
        "http://127.0.0.1:8227/",
        json.dumps(
            {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
        ).encode(),
        {"Content-Type": "application/json"},
    )
    client = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with client.open(request, timeout=9) as stream:
        reply = json.load(stream)
    require(reply.get("id") == 1 and "result" in reply, "RPC rejected")
    result = reply["result"]
    if method in {"get_payment", "send_payment"}:
        # Do not copy payment preimages to the operator process.
        return {key: result[key] for key in ("payment_hash", "status", "fee")}
    return result


def rpc(role, method, *params):
    # Keep invoice payloads off argv. Never echo upstream errors.
    result = subprocess.run(
        [
            "docker",
            "compose",
            "-p",
            "fanfold-pudge-nodes",
            "-f",
            str(HERE / "compose.yml"),
            "exec",
            "-T",
            role,
            "python3",
            "/app/pilot.py",
            "request",
        ],
        input=json.dumps([method, params]),
        text=True,
        capture_output=True,
        check=False,
        timeout=18,
    )
    require(result.returncode == 0, f"{role} {method} unavailable or rejected")
    return json.loads(result.stdout)


def identity(info):
    require(
        info["chain_hash"] == PUDGE and info["version"] == "0.10.1",
        "Unexpected chain or FNN",
    )
    require(
        int(info["auto_accept_channel_ckb_funding_amount"], 16) == 0,
        "Disable auto-accept",
    )
    key = info["pubkey"]
    lock = info["default_funding_lock_script"]["args"]
    require(
        NODE.fullmatch(key) and re.fullmatch(r"0x[0-9a-f]{40}", lock),
        "Unexpected identity",
    )
    return {"node": key, "lock": lock}


def pair():
    nodes = [identity(rpc(role, "node_info")) for role in ROLES]
    for field in ("node", "lock"):
        require(nodes[0][field] != nodes[1][field], "The profiles are not separate")
    return nodes


def linked(receiver):
    return any(
        peer["pubkey"] == receiver for peer in rpc("payer", "list_peers")["peers"]
    )


def channels(role, peer, pending=False):
    return rpc(role, "list_channels", {"pubkey": peer, "only_pending": pending})[
        "channels"
    ]


def available(a, b):
    # Demand agreement on the same native channel on both nodes.
    def usable(ch):
        return (
            ch["state"]["state_name"] == "ChannelReady"
            and ch["enabled"]
            and not ch.get("funding_udt_type_script")
            and not ch["is_public"]
        )

    first, second = [list(filter(usable, side)) for side in (a, b)]
    require(len(first) == len(second) == 1, "Expected one ready private channel")
    src, dst = first[0], second[0]
    require(
        src["channel_id"] == dst["channel_id"]
        and src["channel_outpoint"]
        and src["channel_outpoint"] == dst["channel_outpoint"],
        "Channel identities differ",
    )
    return min(int(src["local_balance"], 16), int(dst["remote_balance"], 16))


def approve(prompt):
    require(sys.stdin.isatty() and sys.stderr.isatty(), "Interactive console required")
    require(
        input(f"Type {prompt} to approve, or Enter to abort: ") == prompt, "Aborted"
    )


def mark(directory, name):
    # Persist before dispatch. Never infer failure from a timeout.
    try:
        with (directory / name).open("x") as f:
            f.write("requested\n")
            f.flush()
            os.fsync(f.fileno())
    except FileExistsError:
        raise Stop("Already requested. Check the original operation.")


def open_channel(directory, payer, receiver):
    require(linked(receiver), "Connect the two nodes first")
    for role, peer in zip(ROLES, (receiver, payer)):
        require(
            not channels(role, peer) and not channels(role, peer, True),
            "Existing or pending channel. Inspect status.",
        )
    print(
        "Pudge on-chain funding: 499 test CKB from payer, 250 from receiver, plus chain fees."
    )
    approve("OPEN PUDGE")
    mark(directory, "opening")
    result = rpc(
        "payer",
        "open_channel",
        {
            "pubkey": receiver,
            "funding_amount": hex(499 * CKB),
            "public": False,
        },
    )
    temp = result["temporary_channel_id"]
    require(HASH.fullmatch(temp), "Invalid channel ID")
    for _ in range(20):
        pending = channels("receiver", payer, True)
        if any(
            c["channel_id"] == temp
            and c["is_acceptor"]
            and c["pubkey"] == payer
            and not c.get("funding_udt_type_script")
            for c in pending
        ):
            response = rpc(
                "receiver",
                "accept_channel",
                {
                    "temporary_channel_id": temp,
                    "funding_amount": hex(250 * CKB),
                },
            )
            print("Waiting for chain confirmation", response["channel_id"])
            return
        time.sleep(1)
    raise Stop("Channel still pending. Inspect status before any recovery.")


def validate(invoice, bill, address, receiver):
    require(
        bill["invoice_address"] == address
        and bill["invoice"] == invoice
        and bill["status"] == "Open",
        "Receiver has no matching open invoice",
    )
    require(invoice["currency"] == "Fibt", "Pudge only")
    attrs = invoice["data"]["attrs"]
    require(
        {"payee_public_key": receiver} in attrs
        and {"hash_algorithm": "sha256"} in attrs
        and {"description": "Fanfold"} in attrs
        and not any("udt_script" in a for a in attrs),
        "Expected a native Fanfold invoice for this receiver",
    )
    amount, remainder = divmod(int(invoice["amount"], 16), CKB)
    require(not remainder and 1 <= amount <= 100, "Expected 1–100 whole test CKB")
    return amount


def pay(directory, payer, receiver):
    require(sys.stdin.isatty() and sys.stderr.isatty(), "Interactive console required")
    address = getpass.getpass("Paste the open Fanfold Pudge invoice (hidden): ").strip()
    require(re.fullmatch(r"fibt[a-z0-9]{10,4096}", address), "Expected a Pudge invoice")
    data = rpc("payer", "parse_invoice", {"invoice": address})["invoice"]
    payment_hash = data["data"]["payment_hash"]
    require(HASH.fullmatch(payment_hash), "Invalid payment hash")

    def verify():
        bill = rpc("receiver", "get_invoice", {"payment_hash": payment_hash})
        return validate(data, bill, address, receiver)

    amount = verify()
    require(
        linked(receiver)
        and available(channels("payer", receiver), channels("receiver", payer))
        >= amount * CKB,
        "Insufficient inbound liquidity or offline peer",
    )
    request = {"invoice": address, "timeout": "0xe10", "max_fee_amount": "0x0"}
    quote = rpc("payer", "send_payment", {**request, "dry_run": True})
    require(
        int(quote["fee"], 16) == 0 and quote["payment_hash"] == payment_hash,
        "Unexpected quote",
    )
    print(
        f"Hold {amount} test CKB. Routing fee 0. Receiver {receiver}. Hash {payment_hash}"
    )
    approve(f"PAY {amount}")
    require(verify() == amount, "Invoice changed")
    mark(directory, payment_hash)
    result = rpc("payer", "send_payment", request)
    require(
        result["payment_hash"] == payment_hash,
        "Unexpected result. Inspect the receipt.",
    )
    print("Submitted once. Check the hold and eventual outcome using the hash.")


def main(args):
    os.umask(0o077)
    if args == ["request"]:
        require(
            HERE == Path("/app") and not sys.stdin.isatty(), "Container transport only"
        )
        method, params = json.load(sys.stdin)
        print(json.dumps(local_rpc(method, params)))
        return
    if args == ["health"]:
        identity(local_rpc("node_info", []))
        return
    require(
        args in (["status"], ["pair"], ["connect"], ["open"], ["pay"])
        or (len(args) == 2 and args[0] == "receipt" and HASH.fullmatch(args[1])),
        "Use status, pair, connect, open, pay or receipt HASH",
    )
    root = Path(os.environ.get("FANFOLD_PUDGE_ROOT", ""))
    require(root.is_absolute() and root.is_dir(), "Set FANFOLD_PUDGE_ROOT")
    directory = root / "operator"
    pins = directory / "pair.json"
    values = pair()
    for role, value in zip(ROLES, values):
        print(f"{role} {value['node']} · funding lock {value['lock']}")
    if args == ["pair"]:
        approve("PAIR PUDGE")
        directory.mkdir(mode=0o700, exist_ok=True)
        with pins.open("x") as f:
            json.dump(values, f)
        return
    if not pins.is_file():
        require(
            args == ["status"], "Verify the funding locks and pair the profiles first"
        )
        return
    require(
        values == json.loads(pins.read_text()),
        "Profile changed. Restore the original pair.",
    )
    payer, receiver = [item["node"] for item in values]
    if args == ["status"]:
        print("Peer connected", linked(receiver))
        lists = []
        for role, peer in zip(ROLES, (receiver, payer)):
            rows = channels(role, peer)
            lists.append(rows)
            print(role, "pending", len(channels(role, peer, True)))
            for row in rows:
                print(row["channel_id"], row["state"]["state_name"])
                outpoint = row.get("channel_outpoint") or ""
                if re.fullmatch(r"0x[0-9a-f]{72}", outpoint):
                    print("Funding transaction", outpoint[:66])
        if all(lists):
            print("Matched payer-to-receiver balance in shannons", available(*lists))
    elif args == ["connect"]:
        if not linked(receiver):
            rpc("payer", "connect_peer", {})
        print("Check status before opening a channel.")
    elif args == ["open"]:
        open_channel(directory, payer, receiver)
    elif args == ["pay"]:
        pay(directory, payer, receiver)
    else:
        query = {"payment_hash": args[1]}
        print("Payer", rpc("payer", "get_payment", query)["status"])
        print("Receiver", rpc("receiver", "get_invoice", query)["status"])


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except Stop as exc:
        sys.exit(str(exc))
    except (
        OSError,
        EOFError,
        ValueError,
        TypeError,
        KeyError,
        subprocess.SubprocessError,
        KeyboardInterrupt,
    ):
        sys.exit(
            "Operation incomplete. Inspect status or the original receipt before retrying."
        )
