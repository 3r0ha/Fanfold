# Operate a private Fanfold service

Run the following commands at the repository root with Docker Engine or Docker Desktop and Docker Compose 2.23.1 or later for [inline configs](https://docs.docker.com/reference/compose-file/configs/). This configuration starts one web service and its own PostgreSQL database on one machine. It supports free shows, request moderation, accounts, page design, scenario drafts and open components. Fiber payments are off. For test payments use the separate [private devnet setup](payments.md).

## Start and verify

```sh
docker compose -f live/compose.yml config -q
docker compose -f live/compose.yml up -d --build --wait
docker compose -f live/compose.yml ps
curl --fail --silent --show-error http://127.0.0.1:4330/api/health
curl --fail --silent --show-error http://127.0.0.1:4330/api/config
```

Open [Fanfold](http://127.0.0.1:4330/) on the Docker host. The health endpoint queries PostgreSQL and returns `{"ok":true}`. Each new channel starts with six free offers. Previously saved prices stay unchanged. The default Compose configuration returns `{"payments":false,"viewerPayer":"shared"}`. The `payments` flag controls whether paid actions are available. These checks cover service readiness. To check a show, register a local account, enable a free request on its page, send one from another browser profile and accept it in the inbox. Start the show from Host and verify the outcome in both profiles.

**Choose a different port** by running `export FANFOLD_HTTP_PORT=4337` before the commands above. Use the same port for both curl checks. Keep the setting for subsequent Compose commands. Update local links, OBS sources and the MCP client's `FANFOLD_PORT` to match. The [MCP process](mcp.md) runs on the host.

**Pause for maintenance** after finishing the current show.

```sh
docker compose -f live/compose.yml stop
docker compose -f live/compose.yml up -d --wait
```

`docker compose -f live/compose.yml down` removes the containers while keeping named volumes. Avoid `down -v` on an installation you want to keep. Docker restarts services after a crash. A failing health check alone does not restart a running process.

## Where the data lives

| Storage          | Contents                                                                                                                       |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `fanfold_data`   | PostgreSQL tables for channels, sessions, viewer requests, show history, server drafts, uploaded artwork and catalog entries   |
| `fanfold_socket` | Local database socket. A fresh PostgreSQL process recreates it.                                                                |
| Browser profile  | Sign-in and guest cookies, local working copies and browser preferences. Save studio work as a draft before changing browsers. |

A different Compose project name creates separate volumes. Pass `-f live/compose.yml` for the free installation. The root Compose file starts PostgreSQL for the native devnet launcher. The two installations on ports 4330 and 4320 use separate databases and browser storage, but HTTP cookies for the same host can be shared across ports. Use different browser profiles if you work with both.

PostgreSQL has no network interface outside its container. The application connects over a private Unix socket as a limited database role. Only mount that socket in the supplied containers. The web process runs as the Node user with a read-only filesystem. The build uses the repository lockfile and pinned multi-architecture images. Local state, environment files and private devnet files are excluded from the build context.

## Back up the database

Do this before upgrading and on a regular schedule. Finish live rounds first. Keep a second, encrypted copy outside the Docker host. The archive includes private viewer submissions, account password hashes and image files. Active creator sessions are omitted so creators sign in again after restoration.

```sh
umask 077
mkdir -p .local/backups
archive=".local/backups/fanfold-$(date -u +%Y%m%dT%H%M%SZ).dump"
docker compose -f live/compose.yml exec -T db \
  pg_dump -U fanfold -d fanfold -Fc --exclude-table-data=public.ff_creator_sessions \
  > "$archive.partial" &&
docker compose -f live/compose.yml exec -T db \
  pg_restore --list < "$archive.partial" > /dev/null &&
mv "$archive.partial" "$archive"
```

A readable archive index does not establish that the database can be restored. Rehearse a restore periodically. Keep the matching application source, lockfile, Dockerfile and Compose file with each release. The service retains past requests and uploaded images. The 30-minute request expiry controls moderation eligibility and does not erase the stored submission. Plan retention, access and disk capacity accordingly.

## Restore into an empty installation

Use a fresh project name and unused port. Leave the original database intact. Set `archive` to the desired dump path if opening a new shell. Run the application version matching the backup first.

```sh
export FANFOLD_HTTP_PORT=4338
restore_project="fanfold-recovery-$(date -u +%Y%m%d%H%M%S)"
docker compose -p "$restore_project" -f live/compose.yml up -d --wait db
docker compose -p "$restore_project" -f live/compose.yml exec -T db \
  pg_restore -U fanfold -d fanfold --no-owner --no-acl --single-transaction \
  --exit-on-error < "$archive"
docker compose -p "$restore_project" -f live/compose.yml up -d --build --wait
curl --fail --silent --show-error "http://127.0.0.1:$FANFOLD_HTTP_PORT/api/health"
```

Check a known creator login, page, saved scenario, image and previous show before switching over. Keep the recovery project name for subsequent commands. Set `FANFOLD_HTTP_PORT` back to the original port when returning to the original project. To use the restored project at the old address, stop the old project first, then start the restored one with its own `-p` name and the desired port.

## Upgrade and troubleshoot

Back up first. Rebuild with `docker compose -f live/compose.yml up -d --build --wait` and repeat the readiness and show checks. The server applies its schema changes at startup. For rollback, restore the pre-upgrade backup into an empty project using the previous release. Move PostgreSQL across major versions with a tested dump and restore.

| Symptom                               | Action                                                                                                                                                              |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web or DB unhealthy                   | Run `docker compose -f live/compose.yml logs --tail 100 web db`. Confirm the socket volume belongs to this project, the database is healthy and Docker has space.   |
| HTTP 403                              | Use the exact configured origin, including `127.0.0.1` and the selected port. `localhost` and a LAN hostname are different origins.                                 |
| Studio appears empty                  | Check the account, port, Compose project and browser profile. Check `docker volume ls` before initializing a second installation.                                   |
| Paid actions unavailable              | Expected in this configuration. Set a request's amount to zero for a free show. Use the devnet stack for test CKB.                                                  |
| An OBS source is blank                | Verify the URL generated for this channel and port. Arm video or start the camera in its own visible window. The graphics overlay stays transparent outside a show. |
| MCP drafts appear in another database | Set the client's `FANFOLD_PORT` to the web port, then restart its stdio process.                                                                                    |
| MCP review unavailable | The Compose service supports shared drafts, public data and PNGs. [One-time browser actions](mcp.md#browser-actions) need the host app listening only on `127.0.0.1` with a matching HTTP origin and port. |
| OBS shows the card without speech | Check [donation audio](handbook.md#obs-outputs). Choose the intended output in Host, then verify the matching track in the OBS mixer with a free message test. |

The browser-facing port is bound to the host loopback interface. Links work on that machine. Public hosting, account recovery, real-money payouts, abuse response, backup scheduling and monitoring require separate operational work. Keep wallet RPC ports private. Never reuse this Compose database as a substitute for a live Fiber ledger.

## Separate devnet installation

The supplied Compose service runs with `FANFOLD_PAYMENTS=off`. Leave it that way. For local Fiber tests, use the separate host process and its matching devnet database. The default two-node setup has one shared payer and one shared recipient. The launcher starts only that pair of Fiber nodes.

For [externally funded viewer requests](payments.md#choose-the-viewer-payer), set `FANFOLD_VIEWER_PAYER=external` on the separate host process and restart it. Check `GET /api/config` for `payments: true` and `viewerPayer: "external"`. The viewer needs a separate node with a route to the recipient on the same private devnet. Already accepted requests keep their original method. Standalone pledges and catalog orders use the shared node. See [settlement checks](settlement.md) and the `npm run live:external` integration check.

An operator who already runs extra local recipients can use [dedicated devnet recipients](payments.md#dedicated-devnet-recipients). Set `FANFOLD_RECIPIENTS_FILE` for the host process only. Keep the mapping alongside the private installation's configuration outside the build context. It does not create nodes, supply liquidity or enable payments in Compose. A successful health check only confirms database connectivity.

On the first upgrade, keep the original chain and both original nodes configured so that existing reservations remain tied to the correct shared recipient. The server reads both files at startup. If startup reports `Invalid or unreadable FANFOLD_RECIPIENTS_FILE`, check the file path, permissions and JSON fields. For `Conflicting routes in FANFOLD_RECIPIENTS_FILE`, check for reused keys or ports and duplicate active handles. Keep retired entries available while their reservations are unresolved.
