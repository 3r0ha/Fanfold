// Loaded with --import by the opt-in web container only. Keep the existing
// receiver client on loopback. The other end validates every RPC operation.
import { createServer } from "node:http";
import { createConnection } from "node:net";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { isMainThread } from "node:worker_threads";

function exchange(body) {
  return new Promise((resolve, reject) => {
    const socket = createConnection("/run/fiber/receiver.sock");
    const fail = () => {
      socket.destroy();
      reject(new Error("Receiver unavailable"));
    };
    let reply = "";
    socket.setEncoding("utf8");
    socket.setTimeout(5500, fail);
    socket.on("error", fail);
    socket.on("connect", () => socket.write(`${body}\n`));
    socket.on("data", (chunk) => {
      reply += chunk;
      if (reply.length > 65536) fail();
    });
    socket.on("end", () => {
      try {
        resolve(JSON.parse(reply));
      } catch {
        fail();
      }
    });
  });
}

async function start() {
  const env = process.env;
  if (
    env.FANFOLD_PARTNER_SANDBOX !== "on" ||
    env.FANFOLD_PAYMENTS !== "off" ||
    env.FANFOLD_VIEWER_PAYER !== "external" ||
    !env.FANFOLD_SANDBOX_ACCOUNTS ||
    env.FIBER_RECIPIENT_PORT !== "18222" ||
    env.FANFOLD_DEVNET_FILE !== "/run/fiber/devnet.json" ||
    env.FANFOLD_RECIPIENTS_FILE !== undefined
  )
    throw new Error("Expected an isolated partner sandbox");

  const pins = JSON.parse(readFileSync(env.FANFOLD_DEVNET_FILE, "utf8"));
  let info;
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      info = await exchange(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "node_info",
          params: [],
        }),
      );
      break;
    } catch {
      if (attempt < 7)
        await new Promise((resolve) => setTimeout(resolve, 1200));
    }
  }
  if (!info) {
    // A cold node restart must not take public sign-in or free briefs down.
    // Do not change the global payer switch or substitute another node.
    env.FANFOLD_PARTNER_SANDBOX = "off";
    console.warn(
      "Receiver offline. Serving free placements only until web restarts.",
    );
    return;
  }
  if (
    info.result?.pubkey !== pins.recipient ||
    info.result?.chain_hash !== pins.chain ||
    info.result?.version !== "0.10.1"
  )
    throw new Error("Unexpected sandbox receiver");

  const server = createServer({ requestTimeout: 5000 }, async (req, res) => {
    try {
      if (
        req.method !== "POST" ||
        req.url !== "/" ||
        req.headers.host !== "127.0.0.1:18222"
      ) {
        res.writeHead(403).end();
        return;
      }
      let body = "";
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 4096) {
          res.writeHead(413).end();
          return;
        }
      }
      const result = await exchange(JSON.stringify(JSON.parse(body)));
      res
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify(result));
    } catch {
      res.writeHead(503).end();
    }
  });
  server.listen(18222, "127.0.0.1");
  await once(server, "listening");
  server.unref();
}

// Node propagates --import to workers, including the PNG decoder.
if (isMainThread) await start();
