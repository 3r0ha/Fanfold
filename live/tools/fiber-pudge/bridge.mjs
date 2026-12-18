// The sidecar joins the receiver's network namespace. The only listener it
// creates is a Unix socket on a dedicated handoff volume.
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { request } from "node:http";
import { createConnection, createServer } from "node:net";
import { join } from "node:path";

export const chain =
  "0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606";
const handoff = "/run/fiber";
const socketPath = join(handoff, "receiver.sock");
const history = "/var/lib/fanfold";
const header = { jsonrpc: "2.0", id: 1 };
const shannons = 100000000n;
const absent = Symbol("explicit invoice absence");

function check(ok) {
  if (!ok) throw Error("Unexpected Pudge receiver configuration or response.");
}

function exactKeys(value, keys) {
  check(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).length === keys.length &&
      keys.every((k) => Object.hasOwn(value, k)),
  );
}
function hash(value) {
  check(typeof value === "string" && /^0x[0-9a-f]{64}$/.test(value));
}
function amount(value) {
  check(typeof value === "string" && /^0x[0-9a-f]{1,10}$/.test(value));
  const n = BigInt(value);
  check(n >= shannons && n <= 100n * shannons && n % shannons === 0n);
}
export function pinsFor(recipient) {
  check(typeof recipient === "string" && /^0[23][a-f0-9]{64}$/.test(recipient));
  return { network: "CKB testnet Pudge", chain, recipient, version: "0.10.1" };
}
function verify(info, pins) {
  check(
    info?.chain_hash === chain &&
      info.pubkey === pins.recipient &&
      info.version === pins.version,
  );
  return { chain_hash: chain, pubkey: info.pubkey, version: info.version };
}

// A timeout, malformed response or wrong network must never be treated as
// an absent invoice. Only an explicit FNN result allows a create attempt.
export function response(body, method) {
  check(body?.id === 1 && body.jsonrpc === "2.0");
  if (Object.hasOwn(body, "error")) {
    check(
      !Object.hasOwn(body, "result") &&
        method === "get_invoice" &&
        body.error?.message === "invoice not found",
    );
    return absent;
  }
  check(Object.hasOwn(body, "result"));
  return body.result;
}
export function localRpc(port) {
  check(Number.isInteger(port) && port >= 1024 && port <= 65535);
  return (method, params = []) =>
    new Promise((resolve, reject) => {
      const req = request(
        {
          host: "127.0.0.1",
          port,
          path: "/",
          method: "POST",
          agent: false,
          signal: AbortSignal.timeout(1500),
          headers: { "Content-Type": "application/json" },
        },
        async (res) => {
          try {
            check(res.statusCode === 200);
            const chunks = [];
            let size = 0;
            for await (const piece of res) {
              size += piece.length;
              check(size <= 1048576);
              chunks.push(piece);
            }
            resolve(
              response(JSON.parse(Buffer.concat(chunks).toString()), method),
            );
          } catch (e) {
            res.destroy();
            reject(e);
          }
        },
      );
      req.on("error", reject);
      req.end(JSON.stringify({ ...header, method, params }));
    });
}

function validate(request) {
  exactKeys(request, ["id", "jsonrpc", "method", "params"]);
  const { method, params } = request;
  check(request.id === 1 && request.jsonrpc === "2.0" && Array.isArray(params));
  if (method === "node_info") return check(params.length === 0);
  check(params.length === 1);
  const arg = params[0];
  hash(arg?.payment_hash);
  if (method === "new_invoice") {
    exactKeys(arg, [
      "payment_hash",
      "description",
      "amount",
      "currency",
      "hash_algorithm",
      "expiry",
    ]);
    amount(arg.amount);
    check(
      arg.description === "Fanfold" &&
        arg.currency === "Fibt" &&
        arg.hash_algorithm === "sha256" &&
        arg.expiry === "0xe10",
    );
  } else if (method === "settle_invoice") {
    exactKeys(arg, ["payment_hash", "payment_preimage"]);
    hash(arg.payment_preimage);
    const digest = createHash("sha256")
      .update(Buffer.from(arg.payment_preimage.slice(2), "hex"))
      .digest("hex");
    check("0x" + digest === arg.payment_hash);
  } else {
    check(method === "get_invoice" || method === "cancel_invoice");
    exactKeys(arg, ["payment_hash"]);
  }
}
function invoice(bill, expected, value, recipient) {
  const {
    invoice_address,
    invoice: { currency, amount: actual, data },
  } = bill;
  check(
    currency === "Fibt" &&
      typeof invoice_address === "string" &&
      invoice_address.startsWith("fibt") &&
      invoice_address.length <= 4096,
  );
  check(data.payment_hash === expected && actual === value);
  check(
    typeof data.timestamp === "string" && /^0x[a-f0-9]+$/.test(data.timestamp),
  );
  const attrs = data.attrs;
  check(Array.isArray(attrs) && !attrs.some((a) => "udt_script" in a));
  for (const [k, v] of [
    ["payee_public_key", recipient],
    ["description", "Fanfold"],
    ["hash_algorithm", "sha256"],
    ["expiry_time", "0xe10"],
  ]) {
    const values = attrs.filter((a) => Object.hasOwn(a, k));
    check(values.length === 1 && values[0][k] === v);
  }
  // Forward just the reconciliation fields. In particular no preimage or
  // extra node metadata can reach the web process through a response.
  return {
    invoice_address,
    invoice: {
      currency,
      amount: actual,
      data: {
        payment_hash: expected,
        timestamp: data.timestamp,
        attrs: [{ hash_algorithm: "sha256" }, { expiry_time: "0xe10" }],
      },
    },
  };
}

function remember(path, value) {
  try {
    writeFileSync(path, value, { flag: "wx", mode: 0o600, flush: true });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    check(readFileSync(path, "utf8") === value);
  }
}
export function receiver(rpc, pins, dir = history) {
  return async (request) => {
    validate(request);
    const { method, params } = request;
    const info = verify(await rpc("node_info"), pins);
    if (method === "node_info") return { ...header, result: info };
    const { payment_hash } = params[0];
    const path = join(dir, payment_hash);
    const result = await rpc("get_invoice", [{ payment_hash }]);
    if (method === "new_invoice") {
      check(result === absent);
      // Persist intent before FNN can accept a request. If the response is
      // lost, the next observation can still associate this hash and amount.
      remember(path, params[0].amount);
      return {
        ...header,
        result: invoice(
          await rpc(method, params),
          payment_hash,
          params[0].amount,
          pins.recipient,
        ),
      };
    }
    if (result === absent && method === "get_invoice")
      return { ...header, error: { code: -1, message: "invoice not found" } };
    const item = invoice(
      result,
      payment_hash,
      readFileSync(path, "utf8"),
      pins.recipient,
    );
    const status = result.status;
    check(
      ["Open", "Received", "Paid", "Cancelled", "Expired"].includes(status),
    );
    if (method === "get_invoice")
      return { ...header, result: { ...item, status } };
    check(
      status === "Received" ||
        (method === "cancel_invoice" && status === "Open"),
    );
    await rpc(method, params);
    return { ...header, result: {} };
  };
}

export function listen(handler, path) {
  const server = createServer((socket) => {
    socket.on("error", () => socket.destroy());
    socket.setTimeout(5000, () => socket.destroy());
    let line = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => {
      line += chunk;
      if (Buffer.byteLength(line) > 4096) return socket.destroy();
      if (!line.includes("\n")) return;
      socket.pause();
      Promise.resolve()
        .then(() => handler(JSON.parse(line)))
        .then((reply) => socket.end(JSON.stringify(reply)))
        .catch(() => socket.destroy());
    });
  });
  server.maxConnections = 32;
  return server.listen(path);
}

async function health(pins) {
  const socket = createConnection(socketPath);
  socket.setTimeout(5000, () => socket.destroy());
  socket.write(
    JSON.stringify({ ...header, method: "node_info", params: [] }) + "\n",
  );
  let reply = "";
  for await (const chunk of socket) reply += chunk;
  verify(response(JSON.parse(reply), "node_info"), pins);
}

export function canReceive(channels) {
  return channels.some(
    (ch) =>
      ch.state?.state_name === "ChannelReady" &&
      ch.enabled !== false &&
      !ch.funding_udt_type_script &&
      BigInt(ch.remote_balance) >= shannons,
  );
}
async function main() {
  process.umask(0o077);
  const pins = pinsFor(process.env.FANFOLD_PUDGE_RECIPIENT);
  const rpc = localRpc(Number(process.env.FANFOLD_FNN_RPC_PORT ?? "8227"));
  const mode = process.argv[2];
  if (mode === "health" || mode === "check") {
    await health(pins);
    if (mode === "check") {
      const { channels } = await rpc("list_channels", [{}]);
      if (!canReceive(channels))
        throw Error("No suitable native inbound channel.");
      console.log(
        "Pinned Pudge receiver and socket ready. At least one native channel reports 1 test CKB or more on the remote side. Route availability is unconfirmed.",
      );
    }
    return;
  }
  check(mode === "serve");
  verify(await rpc("node_info"), pins);
  remember(join(history, "identity.json"), JSON.stringify(pins));
  remember(join(handoff, "devnet.json"), JSON.stringify(pins));
  try {
    unlinkSync(socketPath);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  const server = listen(receiver(rpc, pins), socketPath);
  await once(server, "listening");
  console.log("Pudge invoice receiver ready.");
}
if (import.meta.main)
  main().catch(() => {
    console.error(
      "Pudge check failed. Verify the pinned FNN, its loopback RPC, the dedicated volumes and inbound capacity.",
    );
    process.exitCode = 1;
  });
