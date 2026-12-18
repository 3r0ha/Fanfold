# Keep the receiver connected to the public relays that carry its channels.
# Fiber 0.10.1 does not redial a relay after the connection drops, so a relay
# restart would silently close that route until someone reconnects by hand.
# This loop only reads the peer list and dials the two known relays.
import json
import sys
import time
import urllib.request

RPC = "http://127.0.0.1:8227"
RELAYS = {
    "02b6d4e3ab86a2ca2fad6fae0ecb2e1e559e0b911939872a90abdda6d20302be71": "/dns4/bottle.fiber.channel/tcp/8119/p2p/QmXen3eUHhywmutEzydCsW4hXBoeVmdET2FJvMX69XJ1Eo",
    "0291a6576bd5a94bd74b27080a48340875338fff9f6d6361fe6b8db8d0d1912fcc": "/dns4/bracer.fiber.channel/tcp/8119/p2p/QmbKyzq9qUmymW2Gi8Zq7kKVpPiNA1XUJ6uMvsUC4F3p89",
}
opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def rpc(method, params):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params})
    request = urllib.request.Request(RPC, body.encode(), {"Content-Type": "application/json"})
    with opener.open(request, timeout=20) as response:
        reply = json.load(response)
    if reply.get("error"):
        raise RuntimeError(reply["error"].get("message", "RPC error"))
    return reply.get("result")


def log(message):
    print(time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), message, flush=True)


PUDGE = "0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606"

if sys.argv[1:] == ["health"]:
    # Healthy when the node answers on Pudge with 0.10.1 and a channel is ready.
    info = rpc("node_info", [])
    ready = [
        channel
        for channel in rpc("list_channels", [{}])["channels"]
        if channel["state"]["state_name"] == "ChannelReady"
    ]
    if info["chain_hash"] != PUDGE or info["version"] != "0.10.1" or not ready:
        sys.exit("receiver not ready")
    sys.exit(0)

while True:
    try:
        connected = {peer["pubkey"] for peer in rpc("list_peers", [])["peers"]}
        for pubkey, address in RELAYS.items():
            if pubkey not in connected:
                rpc("connect_peer", [{"address": address}])
                log(f"reconnected {address.split('/')[2]}")
    except Exception as error:  # the node may still be starting
        log(f"check failed: {error}")
    sys.stdout.flush()
    time.sleep(60)
