import { test } from "node:test";
import { strict as assert } from "node:assert";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import Fastify from "fastify";
import { PNG } from "pngjs";
import { examples } from "../shared/examples.ts";

const pgAvailable = ["initdb", "pg_ctl"].every(
  (bin) => spawnSync(bin, ["--version"]).status === 0,
);
const digest = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

test(
  "studio media in a separate PostgreSQL database",
  {
    skip: pgAvailable ? false : "Needs PostgreSQL initdb and pg_ctl",
  },
  async (t) => {
    const root = mkdtempSync("/tmp/ff-media-");
    const dir = root + "/db";
    let started = false;
    t.after(() => {
      try {
        if (started) execFileSync("pg_ctl", ["-D", dir, "-m", "fast", "stop"]);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
    execFileSync("initdb", [
      "--locale=C",
      "--encoding=UTF8",
      "--username=ff",
      "--auth=trust",
      "-D",
      dir,
    ]);
    execFileSync("pg_ctl", [
      "-D",
      dir,
      "-l",
      root + "/pg.log",
      "-o",
      "-h '' -k " + root,
      "start",
    ]);
    started = true;
    process.env.DATABASE_URL = "postgres://ff@localhost/postgres?host=" + root;
    const { sql } = await import("../server/db.ts");
    const { registerMedia, verifyMedia } = await import("../server/media.ts");
    const api = Fastify({ bodyLimit: 128 * 1024 });
    try {
      await registerMedia(api);
      api.post("/api/some-other-route", async (req) => req.body);
      const post = (payload: Buffer) =>
        api.inject({
          url: "/api/media/image",
          method: "POST",
          payload,
          headers: { "content-type": "application/octet-stream" },
        });
      const get = (id: string) => api.inject("/api/media/" + id);

      const img = new PNG({ width: 17, height: 8, fill: true });
      img.data.fill(255, 0, 4);
      img.data[3] = 153;
      const png = PNG.sync.write(img);
      const { id: image, width, height } = (await post(png)).json();

      await t.test(
        "images keep geometry and alpha but only normalized pixel data",
        async () => {
          assert.equal(width, img.width);
          assert.equal(height, img.height);
          const result = await get(image);
          assert.equal(result.statusCode, 200);
          assert.equal(result.headers["content-type"], "image/png");
          assert.match(String(result.headers["cache-control"]), /immutable/);
          assert.equal(image, digest(result.rawPayload));
          assert.deepEqual(PNG.sync.read(result.rawPayload).data, img.data);
          assert.equal((await post(png)).json().id, image);
          const [row] = await sql`select count(*)::int as n from ff_media`;
          assert.equal(row.n, 1);
        },
      );
      await t.test("per-route limits, file types and IDs", async () => {
        assert.equal(
          (await post(Buffer.alloc(4 * 1024 * 1024 + 1))).statusCode,
          413,
        );
        assert.equal((await post(png.subarray(0, 20))).statusCode, 400);
        const damaged = Buffer.from(png);
        damaged[damaged.length - 1] ^= 1;
        assert.equal((await post(damaged)).statusCode, 400);
        const wide = new PNG({ width: 2049, height: 1, fill: true });
        assert.equal((await post(PNG.sync.write(wide))).statusCode, 400);
        assert.equal((await get("bad-id")).statusCode, 400);
        assert.equal((await get("0".repeat(64))).statusCode, 404);
        assert.equal(
          (
            await api.inject({
              url: "/api/media/image",
              method: "POST",
              payload: {},
            })
          ).statusCode,
          415,
        );
        assert.equal(
          (
            await api.inject({
              url: "/api/some-other-route",
              method: "POST",
              payload: { ok: true },
            })
          ).statusCode,
          200,
        );
      });
      await t.test(
        "launch checks image references in artwork and masks",
        async () => {
          const scenario = structuredClone(examples[0]);
          const scene = scenario.stages[0];
          scene.mask = {
            parts: [
              {
                kind: "image",
                anchor: "forehead",
                color: "#ffffff",
                x: 0,
                y: 0,
                size: 1,
                rotation: 0,
                asset: image,
              },
            ],
          };
          const layer = scene.layers[0];
          layer.asset = image;
          await verifyMedia(scenario);
          layer.asset = "0".repeat(64);
          await assert.rejects(verifyMedia(scenario), { statusCode: 400 });
          layer.asset = image;
          scene.mask.parts[0].asset = "1".repeat(64);
          await assert.rejects(verifyMedia(scenario), { statusCode: 400 });
        },
      );
    } finally {
      await api.close();
      await sql.end();
    }
  },
);
