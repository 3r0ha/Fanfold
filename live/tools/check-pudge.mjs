// Offline only. Validate Compose with placeholders and exercise the payment
// contract against a temporary local database and simulated receiver replies.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { devNull } from "node:os";

const cwd = fileURLToPath(new URL("../../", import.meta.url));
const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  LANG: "C",
  FANFOLD_PUBLIC_ORIGIN: "https://pilot.example.org",
  FANFOLD_SANDBOX_ACCOUNTS: "pilotbrand,pilotcreator",
  FANFOLD_PUDGE_ROOT: "/tmp/fanfold-pudge-offline-fixture",
  FANFOLD_FNN_CONTAINER: "fanfold-pudge-nodes-receiver-1",
  FANFOLD_PUDGE_RECIPIENT: "02" + "1".repeat(64),
};
const run = (binary, ...args) =>
  execFileSync(binary, args, { cwd, env, stdio: "inherit" });
function configuration(project, files) {
  const raw = execFileSync(
    "docker",
    [
      "compose",
      "--env-file",
      devNull,
      "-p",
      project,
      ...files.flatMap((path) => ["-f", path]),
      "config",
      "--format",
      "json",
    ],
    { cwd, env, encoding: "utf8" },
  );
  return JSON.parse(raw).services;
}

for (const tool of ["pg_ctl", "initdb"]) run(tool, "--version");
const nodes = configuration("fanfold-pudge-nodes", [
  "live/tools/pudge-nodes/compose.yml",
]);
const pilot = configuration("fanfold-pudge", [
  "live/compose.yml",
  "live/compose.https.yml",
  "live/tools/fiber-pudge/compose.yml",
]);
const bridge = pilot["pudge-bridge"];
assert.equal(bridge.network_mode, "container:" + env.FANFOLD_FNN_CONTAINER);
for (const service of [nodes.payer, nodes.receiver, bridge]) {
  assert.equal(service.ports?.length ?? 0, 0);
  assert.equal(service.read_only, true);
}
assert.equal(
  nodes.payer.volumes.some((a) =>
    nodes.receiver.volumes.some((b) => a.source === b.source),
  ),
  false,
);
const web = pilot.web;
assert.equal(web.environment.FANFOLD_FIBER_NETWORK, "pudge");
assert.equal(web.environment.FANFOLD_PAYMENTS, "off");
assert.equal(web.environment.FANFOLD_VIEWER_PAYER, "external");
assert.equal(web.environment.FANFOLD_PARTNER_SANDBOX, "on");
assert(web.volumes.some((v) => v.target === "/run/fiber" && v.read_only));
assert(web.ports.every((p) => p.host_ip === "127.0.0.1"));
console.log("Pudge Compose checks passed. No services started.");
run(
  "python3",
  "-B",
  "-m",
  "unittest",
  "discover",
  "-s",
  "live/tools/pudge-nodes",
);
run(
  process.execPath,
  "--test",
  "--test-concurrency=2",
  "live/tools/fiber-pudge/bridge.test.mjs",
  "live/tests/pudge.test.ts",
  "live/tests/pudgeBooking.test.ts",
  "live/tests/partnerSandbox.test.ts",
  "live/tests/statement.test.ts",
);
