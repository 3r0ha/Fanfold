# Pair two Fiber nodes on Pudge

This optional operator setup puts a payer and a receiver in separate FNN 0.10.1 containers on **public CKB Testnet Pudge**. The CKB funding transaction is public. The Fiber channel runs directly between these two peers on a Docker bridge. A third party cannot pay through this private channel without an additional route. Both profiles belong to the operator. Test CKB have no cash value.

No service publishes a host port. Fiber JSON-RPC is available only on each container’s loopback. The nodes use the [upstream testnet CKB RPC and contracts](https://github.com/nervosnetwork/fiber/blob/v0.10.1/config/testnet/config.yml) with no public Fiber bootnodes, auto-acceptance or token channels. The contract entries in `config.yml` are covered by [the upstream license](FIBER-LICENSE).

## Check the files offline

Run from the repository root. These commands create no profiles, run no containers and send no requests.

```sh
python3 -B -m unittest discover -s live/tools/pudge-nodes
sh -n live/tools/pudge-nodes/start.sh
FANFOLD_PUDGE_ROOT=/tmp/unused docker compose -f live/tools/pudge-nodes/compose.yml config --quiet
```

## Build when ready

Use a Linux x86-64 operator account with Docker Compose v2 or newer, Python 3.10+, OpenSSL and [ckb-cli](https://github.com/nervosnetwork/ckb-cli/releases). The directories below must belong to UID 1000, the runtime user. Run as that user. Keep data outside the repository. A dedicated operator account with Docker access controls both test nodes.

```sh
export FANFOLD_PUDGE_ROOT="$HOME/.local/share/fanfold-pudge"
pudge_nodes() {
  docker compose -p fanfold-pudge-nodes -f live/tools/pudge-nodes/compose.yml "$@"
}
pudge_pilot() {
  python3 -B live/tools/pudge-nodes/pilot.py "$@"
}
pudge_nodes build payer
```

The payer and receiver share one image. Its default build downloads and checks the SHA-256 of [the upstream Linux release](https://github.com/nervosnetwork/fiber/releases/tag/v0.10.1). On a machine with a trusted Fanfold devnet build, set `FANFOLD_FNN_SOURCE=fanfold-fiber-sandbox-nodes:latest` in the environment before building to reuse only the executable. No node volume or wallet is imported.

## Prepare fresh profiles

The following one-time provisioning creates two **new test-only keys**. Run it only when ready to manage the new profiles. It refuses to reuse an existing directory. Never use a personal wallet or a mainnet key. Keep each node’s unlock file private. The operator should protect it separately in backups. FNN [encrypts its key on first start](https://github.com/nervosnetwork/fiber/blob/v0.10.1/crates/fiber-lib/src/ckb/config.rs).

```sh
(
  set -eu
  umask 077
  test "$(id -u)" = 1000
  test -n "${FANFOLD_PUDGE_ROOT:?}"
  mkdir -p "$(dirname "$FANFOLD_PUDGE_ROOT")"
  mkdir "$FANFOLD_PUDGE_ROOT"
  for role in payer receiver; do
    folder="$FANFOLD_PUDGE_ROOT/$role"
    mkdir -p "$folder/state/ckb"
    openssl rand -hex 32 > "$folder/state/ckb/key"
    openssl rand -hex 32 > "$folder/passphrase"
    printf '%s\n' "$role"
    ckb-cli util key-info --privkey-path "$folder/state/ckb/key"
  done
)
```

Record only the **testnet** `ckt1…` address and the public lock argument for each role. Check both pairs on the operator console before funding. Use the [Pudge faucet](https://faucet.nervos.org/) for each testnet address. Wait for confirmation on [Pudge Explorer](https://pudge.explorer.nervos.org/). Allow at least 561 test CKB per node for this pilot. The [upstream guide](https://github.com/nervosnetwork/fiber/blob/v0.10.1/docs/public-nodes.md) budgets 499 for the larger channel side, 61 for change and 1 for fees. Exact fees depend on the funding transaction.

## Connect and open once

```sh
pudge_nodes up -d --wait --wait-timeout 300 --no-build
pudge_pilot status
```

Compare both funding locks with the recorded public lock arguments. Each account must have a different lock and a different Fiber public key. Once verified, pin them and connect the peers.

```sh
pudge_pilot pair
pudge_pilot connect
pudge_pilot status
```

Wait for `Peer connected True`. The next command asks for confirmation before committing **499 test CKB from the payer and 250 test CKB from the receiver, plus funding fees**. It records an attempt before dispatch and checks the receiver’s pending channel ID against the payer’s response before accepting.

```sh
pudge_pilot open
pudge_pilot status
```

Check status again as the funding transaction confirms. Both nodes must report the same `ChannelReady` channel. The receiver’s **remote** balance is the payer’s side, which supplies the inbound capacity needed to receive a placement. Verify that the matched balance covers the price. One test CKB is 100,000,000 shannons. The channel funding hash can be checked in Pudge Explorer. Individual off-chain placements have their own payment hashes.

## Request a hold through Fanfold

Follow [the separate HTTPS pilot guide](../fiber-pudge/README.md) with `FANFOLD_FNN_CONTAINER=fanfold-pudge-nodes-receiver-1` and the verified receiver public key from `pudge_pilot status`. Keep the payer out of the web project. Request an invoice only once the operator and creator are ready. The sponsor has a three-minute funding window.

```sh
pudge_pilot pay
```

Paste the private `fibt` invoice into the hidden prompt. The CLI checks a matching open native Pudge invoice, the pinned receiver, channel liquidity, amount and a zero-fee route preview. Compare the displayed amount and hash to the intended booking, then confirm once. Use the displayed payment hash to inspect both sides.

```sh
pudge_pilot receipt 0xYOUR_PAYMENT_HASH
```

A hold should show `Inflight` and `Received`. After the [hold invoice](https://www.fiber.world/docs/build/hold-invoice) settles, look for `Success` and `Paid`. After cancellation, look for `Failed` and `Cancelled`. The app decides whether its playback conditions were met. The network records the payment outcome.

## Recovery

- After a timeout, inspect the original channel or payment hash. Never retry a submission with an unknown outcome. Keep the operator directory and attempt markers intact.
- Use `pudge_pilot connect` to reconnect a stopped peer. If the receiver container is replaced, recreate the web pilot’s bridge against its new network namespace.
- Keep both node profiles, their individual unlock files and the pilot’s database safe. Do not initialize a new profile if a mount is missing. Do not resume a live payment channel from an old snapshot.
- Wait for active holds to finish before stopping services. `pudge_nodes stop` preserves state and leaves the funding transaction in place. This helper does not close channels.
