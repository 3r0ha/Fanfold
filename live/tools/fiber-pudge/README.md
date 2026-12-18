# Receive a sponsorship on public CKB Testnet

Use a **dedicated Pudge receiver** and a separate external payer. This pilot accepts 1–100 whole test CKB per placement. It does not create wallets, open channels, claim funds, or give Fanfold access to the sender. Test CKB have no cash value. All pilot bookings use one operator-controlled receiver. The app records the creator's handle on each booking. It does not forward funds to the creator's personal wallet.

## Prepare the receiver

Use an existing Docker container running FNN 0.10.1 on CKB Testnet Pudge. Keep its [RPC on loopback](https://github.com/nervosnetwork/fiber/blob/v0.10.1/config/testnet/config.yml), usually `127.0.0.1:8227`. Do not publish this port. The bridge expects local HTTP JSON-RPC on the receiver's own loopback. It cannot use an authenticated remote RPC. Supply the verified compressed public key from the operator's `node_info.pubkey`. No keys or wallet files go into this project.

A [faucet claim](https://faucet.nervos.org/) funds a CKB address. Receiving a [hold invoice](https://www.fiber.world/docs/build/hold-invoice) also requires a usable Fiber route and enough inbound capacity. For the first booking, use a ready native CKB channel funded from the payer's side, or a publicly routable receiver with inbound liquidity. See the [public nodes guide](https://github.com/nervosnetwork/fiber/blob/v0.10.1/docs/public-nodes.md). The bridge does not add route hints for a private last hop.

## Start a separate HTTPS pilot

Run from the repository root using Docker Compose v2 or later. Keep the existing devnet and this pilot on separate origins and in separate Compose projects. Set up a reverse proxy from the new HTTPS origin to the local web port. The example uses port 4340. Replace the example origin and the receiver name with your installation.

```sh
export FANFOLD_PUBLIC_ORIGIN=https://pilot.example.org
export FANFOLD_HTTP_PORT=4340
export FANFOLD_FNN_CONTAINER=fanfold-pudge-nodes-receiver-1
export FANFOLD_FNN_RPC_PORT=8227
export FANFOLD_PUDGE_RECIPIENT='replace-with-verified-receiver-public-key'

fanfold_pudge_base() {
  docker compose -p fanfold-pudge -f live/compose.yml -f live/compose.https.yml "$@"
}
fanfold_pudge() {
  fanfold_pudge_base -f live/tools/fiber-pudge/compose.yml "$@"
}
fanfold_pudge_base up -d --wait --build
```

Register two separate accounts on the new installation in free mode. Confirm that you control both. Replace the sample handles below with their exact lowercase names, without the @ sign. Preserve the same shell and Compose project. Do not combine this overlay with the private sandbox overlay.

```sh
export FANFOLD_SANDBOX_ACCOUNTS=sponsorhandle,creatorhandle
fanfold_pudge config --quiet
fanfold_pudge up -d --wait --build pudge-bridge
fanfold_pudge exec -T pudge-bridge node /app/bridge.mjs check
```

The check queries the pinned node through the Unix socket, then reads channel state over loopback. It looks for a ready native channel with at least one test CKB on the remote side. Pending transfers, channel reserves and routing constraints can still prevent payment. The health check only requires the correct receiver to respond so existing holds can be reconciled even when inbound capacity runs low.

After the check passes, enable the web overlay.

```sh
fanfold_pudge up -d --wait --build web
```

Only approved handles can use paid sponsorships. Keep the creator profile unlisted for a private trial. Free briefs and listed profiles remain public. Agree on a one-test-CKB spot and prepare it only when the sponsor is ready. The sponsor requests the invoice from their browser and pays it once from a separate Pudge Fiber node. Confirm the invoice starts with `fibt`, the amount and recipient match the booking, and the hold appears before starting the placement. In case of an uncertain result, check the original receipt and payment hash before doing anything else.

## Isolation and recovery

- The bridge joins only the receiver container's network namespace. The web service sees the Unix socket and public pins on a read-only volume. The adapter listens on `127.0.0.1:18222` inside web. Neither service publishes a Fiber port.
- The bridge checks the Pudge genesis, node version and public key on each call. It accepts only `node_info`, `new_invoice`, `get_invoice`, `cancel_invoice` and `settle_invoice` for the pilot. Only the local operator check can request `list_channels`. The bridge records hashes and amounts on a separate persistent volume before creating invoices and never stores preimages there.
- **There is no automatic switch to devnet.** The shared web adapter may request free mode if the socket goes offline at startup. The Pudge network guard rejects that configuration and web stays unavailable until the receiver is restored. A changed identity or wrong genesis also blocks startup. If Docker replaces the receiver container, recreate the bridge against the replacement with the same identity and check it before restarting web.
- Preserve the database, receiver state, `pudge-history` and `pudge-handoff` volumes together. Wait for all holds to settle or cancel before changing networks, removing accounts or stopping the pilot. Use `fanfold_pudge stop` to retain the state.

Run the offline checks from the repository root with `node --test live/tools/fiber-pudge/bridge.test.mjs`. They use synthetic data, temporary files and a local RPC test double. They do not prove a public route is available.
