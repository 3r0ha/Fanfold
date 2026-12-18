# Invite-only Fiber sponsorship sandbox

Use this for a supervised demo with two registered Fanfold accounts. The creator and sponsor negotiate in a separate HTTPS installation. A trusted operator approves one invoice at a time in a terminal. The sender is a separate FNN instance controlled by the operator. A browser visitor does not get a wallet, access to the sender, or a withdrawable balance.

## What runs

- One Linux x86-64 container starts CKB 0.210.0 and two Fiber 0.10.1 nodes on its own `ckb_dev`. The [existing bootstrap](../../../scripts/fiber_nodes.py) checks release digests, builds a fresh genesis, funds the two local test identities and opens a 10,000 test CKB channel. The image includes the [devnet specification](https://github.com/nervosnetwork/fiber/blob/v0.10.1/tests/nodes/deployer/dev.toml) and contracts. Keys are generated inside the private state volume on first start.
- [Docker's none network](https://docs.docker.com/engine/network/drivers/none/) leaves only loopback. No RPC, peer or wallet port is published. Build time needs network access to Debian, Docker Hub and GitHub. Runtime node traffic stays inside the container.
- Web uses a read-only handoff volume holding public identity pins and a Unix socket. The bridge listens at `127.0.0.1:18222` **inside web**. Only `node_info`, `get_invoice`, `new_invoice`, `settle_invoice` and `cancel_invoice` on the receiver pass the filter. Invoices require 1–100 whole native test CKB, currency `Fibd` and SHA-256. The sending node has no route from web.
- General payments remain off. The server checks both handles on a paid marketplace deal. Everyone else keeps free access. The sandbox uses real private-devnet holds. Overlay reports still come from the creator's device and do not measure actual audience reach.

## Start a separate pilot

Use one Docker Engine with BuildKit, Compose v2 and the repository checkout. Run commands at the repository root. Reserve a **new HTTPS origin** routed by a reverse proxy to `127.0.0.1:4340` on that host. Keep the port local. Replace the example origin below.

```sh
export FANFOLD_PUBLIC_ORIGIN=https://pilot.example.org
export FANFOLD_HTTP_PORT=4340
fiber_nodes() {
  docker compose -p fanfold-fiber-sandbox -f live/tools/fiber-sandbox/compose.yml "$@"
}
fiber_pilot() {
  docker compose -p fanfold-partner-pilot -f live/compose.yml -f live/compose.https.yml "$@"
}
fiber_nodes up --build --wait --wait-timeout 300
fiber_nodes exec nodes python3 sandbox.py check
fiber_pilot up --build --wait
```

The two explicit project names keep both the chain and the application database separate from the public installation. Wait for the health check. A successful check confirms the pinned genesis, both node identities, the channel and the receiver socket. If it fails, run `fiber_nodes logs --tail 30 nodes`. Check the first failing stage before retrying.

Register two accounts on the new site with payments still off. Confirm control of both accounts. Replace the example handles with their exact lowercase names. Keep the same shell and apply the [web overlay last](https://docs.docker.com/compose/how-tos/multiple-compose-files/merge/).

```sh
export FANFOLD_SANDBOX_ACCOUNTS=pilotcreator,pilotsponsor
fiber_pilot -f live/tools/fiber-sandbox/web.yml up --wait
```

This enables `FANFOLD_PARTNER_SANDBOX=on`, `FANFOLD_PAYMENTS=off`, `FANFOLD_VIEWER_PAYER=external` and `FANFOLD_DEVNET_FILE=/run/fiber/devnet.json`. Web requires at least two existing, distinct accounts. Use the same Docker host and UID 1000 for both containers. If using a different nodes project name, set `FANFOLD_RECEIVER_VOLUME` to that project's receiver volume.

## Existing HTTPS demo with Google sign-in

For the managed demo, keep the existing web project and only run the isolated nodes project above. After verifying both accounts, put their handles on one line in `~/.config/fanfold/pilot-handles`, separated by a comma. Keep OAuth settings in their own file. Run `sh live/tools/enable-oauth.sh` from the demo checkout. It applies the overlay and keeps the general payment switch off. Only these two accounts can see paid briefs. Free briefs and listed profiles remain public. Use an unlisted test profile.

Check the receiver with `fiber_nodes exec nodes python3 sandbox.py check`. If it was offline during startup, the site may have started in free mode. Restart web after the check passes and verify that both participants see the pilot notice. A mismatched receiver identity stops startup. To disable the pilot, wait for outstanding holds to close, move the handles file out of the config directory and run the same deployment script again.

## Verify the workflow

1. Sign in separately as creator and sponsor. Save a creator profile. Post a public brief, apply, counter at 1 test CKB and accept. The creator prepares the spot. Use a five-second banner with the live OBS requirement off for the first browser check.
2. The sponsor requests the invoice in the original browser. The approval window is three minutes. The operator must have authorized console access. Keep the invoice private. Run the following in the same shell.

   ```sh
   fiber_nodes exec nodes python3 sandbox.py pay
   ```

3. Paste the invoice into the hidden prompt. The CLI [parses it locally](https://github.com/nervosnetwork/fiber/blob/v0.10.1/crates/fiber-lib/src/rpc/invoice.rs#L266-L299), verifies the matching open receiver invoice and shows the amount and payment hash. Check those details. Type the exact confirmation shown to send once, or press Enter to abort. A network timeout can leave the result unknown. The attempt marker prevents a second submission. Check the original receipt.
4. Start and display the banner. Compare the receipt hash and paid amount with the CLI output. For a cancellation test, create a second booking, enable the live OBS requirement and display the banner only in the browser. Confirm cancellation, absence of a paid receipt and return of the slot.

## Stop and recover

Wait for every hold to settle or cancel before changing the allowlist or stopping nodes. Switch web back to free-only mode with `fiber_pilot up --wait`, then use `fiber_nodes stop`. To resume, run `fiber_nodes up --wait`, check the pair and reapply the overlay. Keep the state, receiver and PostgreSQL data volumes together. A lost chain cannot settle old invoices. Avoid `down -v` or copying a different sandbox's pins. Use a new project pair for a fresh ledger.

Offline checks need only Python and Node. They do not start a server or send payments.

```sh
python3 -B -m unittest discover -s live/tools/fiber-sandbox
node --check live/tools/fiber-sandbox/receiver.mjs
```
