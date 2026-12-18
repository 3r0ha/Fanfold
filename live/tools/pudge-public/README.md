# Public Pudge receiver

The hosted site receives sample and pilot payments on **public CKB Testnet (Pudge)** through this node. It joins the public Fiber network and opens a public channel to a Nervos relay. Any testnet Fiber node with a route to that relay can pay its invoices. Test CKB have no cash value.

The node uses the `fanfold-pudge-fnn:0.10.1` image from [`../pudge-nodes`](../pudge-nodes/README.md) with [`config.yml`](config.yml), based on the upstream [testnet config](https://github.com/nervosnetwork/fiber/blob/v0.10.1/config/testnet/config.yml). RPC stays on the container’s loopback. No host port is published. The [Pudge bridge](../fiber-pudge/README.md) joins this container’s network namespace and allows only `node_info`, `new_invoice`, `get_invoice`, `cancel_invoice` and `settle_invoice`.

## Start

Run as UID 1000 on Linux x86-64 with Docker Compose v2. Build the image once with `docker compose -f live/tools/pudge-nodes/compose.yml build payer`. Create a fresh profile outside the repository, then start the node.

```sh
export FANFOLD_PUDGE_ROOT="$HOME/.local/share/fanfold-pudge-public"
( umask 077; mkdir -p "$FANFOLD_PUDGE_ROOT/receiver/state/ckb"
  openssl rand -hex 32 > "$FANFOLD_PUDGE_ROOT/receiver/state/ckb/key"
  openssl rand -hex 32 > "$FANFOLD_PUDGE_ROOT/receiver/passphrase" )
docker compose -f live/tools/pudge-public/compose.yml up -d
```

`node_info.default_funding_lock_script` gives the funding lock. Fund its testnet address from the [Pudge faucet](https://faucet.nervos.org/).

## Open the public channel

Connect to a relay listed in [Fiber’s network resources](https://www.fiber.world/docs/quick-start/network-resources) and open a public channel of at least 500 CKB. The relay contributes 250 CKB, which gives the receiver about 150 CKB of inbound capacity after reserves.

```json
{"method": "connect_peer", "params": [{"address": "/dns4/bracer.fiber.channel/tcp/8119/p2p/QmbKyzq9qUmymW2Gi8Zq7kKVpPiNA1XUJ6uMvsUC4F3p89", "save": true}]}
{"method": "open_channel", "params": [{"pubkey": "0291a6576bd5a94bd74b27080a48340875338fff9f6d6361fe6b8db8d0d1912fcc", "funding_amount": "0xba43b7400", "public": true}]}
```

Wait for `ChannelReady` in `list_channels`. Each settled payment moves inbound capacity to the receiver’s side. Open another channel before the remote balance runs low, or pay an invoice on another node of yours to move capacity back. The hosted receiver has channels to `bracer` and `bottle`.

Fiber 0.10.1 does not redial a relay after the connection drops, and a channel without a connected peer cannot route. The `relays` service in the same Compose file checks `list_peers` every minute and calls `connect_peer` for a missing relay. It shares the receiver’s network namespace and makes no other calls.

## Hosted installation

The hosted site was switched on 17 December 2026 with `live/compose.yml`, `live/compose.https.yml` and `live/tools/fiber-pudge/compose.yml` in the `fanfold-demo` project. It sets `FANFOLD_FNN_CONTAINER=fanfold-pudge-public-receiver-1` and the receiver public key `029f952f8d1e192cda71ffaa04ed5564bd877a7869c66fac4b8047540db0c930b2`. Recorded payments are in [`live/docs/testnet-payments.json`](../../docs/testnet-payments.json).
