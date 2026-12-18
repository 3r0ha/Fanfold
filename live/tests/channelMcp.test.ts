import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { defaultPage, kinds, PageSchema } from "../shared/channel.ts";
import { masks } from "../shared/masks.ts";
import { styles } from "../shared/pagePresets.ts";
import { validateScenario } from "../shared/scenario.ts";
import { pcmSamples } from "../server/voice.ts";
import { alertSettings } from "../shared/alerts.ts";
import { alertDesignPresets } from "../shared/alertDesign.ts";
import { defaultCue } from "../shared/alertCue.ts";

test("validate_page reports no viewer offers while intake is paused", async (t) => {
  const client = new Client({ name: "page-validation", version: "1" });
  t.after(() => client.close());
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL("../mcp.ts", import.meta.url))],
    }),
  );
  const page = defaultPage("Radio");
  page.offers[0].enabled = false;
  for (const paused of [true, false]) {
    const reply = CallToolResultSchema.parse(
      await client.callTool({
        name: "validate_page",
        arguments: { page: { ...page, paused } },
      }),
    );
    assert.equal(reply.isError, false);
    assert.equal(reply.structuredContent?.paused, paused);
    assert.deepEqual(
      reply.structuredContent?.enabled,
      paused ? [] : page.offers.slice(1),
    );
  }
});

test("donation page and request tools over MCP stdio", async (t) => {
  const page = defaultPage("The Overnight");
  const calls: unknown[] = [];
  let status = 200;
  let response: unknown;
  const stub = createServer(async (req, res) => {
    let body = "";
    req.setEncoding("utf8");
    for await (const part of req) body += part;
    calls.push({
      path: req.url,
      method: req.method,
      origin: req.headers.origin,
      body: body ? JSON.parse(body) : null,
    });
    res.statusCode = status;
    if (status === 307) res.setHeader("Location", "/elsewhere");
    res.end(JSON.stringify(response));
  });
  stub.listen(0, "127.0.0.1");
  await once(stub, "listening");
  const address = stub.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const client = new Client({ name: "fanfold-channel-test", version: "1.0.0" });
  t.after(async () => {
    await client.close();
    await new Promise<void>((resolve) => stub.close(() => resolve()));
  });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL("../mcp.ts", import.meta.url))],
      env: { FANFOLD_PORT: String(address.port) },
    }),
  );
  const call = async (name: string, args: Record<string, unknown>) =>
    CallToolResultSchema.parse(
      await client.callTool({ name, arguments: args }),
    );
  async function read(name: string, args: Record<string, unknown> = {}) {
    const res = await call(name, args);
    assert.ok(!res.isError, JSON.stringify(res.content));
    assert.ok(res.structuredContent);
    return res.structuredContent;
  }
  async function fails(name: string, args: Record<string, unknown>) {
    const res = await call(name, args);
    assert.equal(res.isError, true, JSON.stringify(res.content));
    assert.doesNotMatch(JSON.stringify(res), /dummy response text/);
  }

  await t.test(
    "alert edits preserve full page design, scene positions, masks, slots, pricing and other voice settings",
    async () => {
      const { examples } = await import("../shared/examples.ts");
      const layout = PageSchema.parse({
        ...page,
        ...styles.Broadcast,
        avatar: "a".repeat(64),
        cover: "e".repeat(64),
        messageArt: [
          {
            kind: "text",
            text: "Studio backdrop",
            size: 7,
            color: "#cceeff",
            x: 83.25,
            y: 10,
            rotation: -9,
            duration: 11,
          },
        ],
        offers: [...page.offers].reverse(),
        bannerSlots: ["corner", "upper"],
        challenge: examples[0],
        customMasks: [{ ...masks[0], name: "Luna" }],
      });
      const spec = await read("get_spec");
      assert.deepEqual(spec.defaultAlerts, alertSettings({}));
      assert(spec.alerts);
      const variants = [
        { minimum: 20, sound: "win", accent: "#99cc00" },
        { minimum: 4, sound: "drum", accent: "#1144bb" },
      ];
      const patch = { voiceMinimum: 3, skipSpam: true, variants, volume: 0.66 };
      const result = await read("compose_page", {
        page: layout,
        fields: { alerts: patch },
      });
      const alerts = { ...alertSettings(layout), ...patch };
      assert.deepEqual(result.page, { ...layout, alerts });
      const { messageArt, ...plain } = layout;
      assert.deepEqual(
        await read("compose_page", {
          page: layout,
          fields: { messageArt: null },
        }),
        { page: plain },
      );
      assert.deepEqual(
        await read("compose_page", { page: plain, fields: { messageArt } }),
        { page: layout },
      );
      const next = await read("compose_page", {
        ...result,
        fields: { alerts: { rate: 1.13 } },
      });
      assert.deepEqual(next.page, {
        ...layout,
        alerts: { ...alerts, rate: 1.13 },
      });
      assert.deepEqual((await read("validate_page", next)).alerts, {
        ...alerts,
        rate: 1.13,
      });
      assert.deepEqual(
        await read("compose_page", { ...next, fields: { alerts: null } }),
        { page: layout },
      );
      for (const alerts of [
        { variants: [variants[0], variants[0]] },
        { rate: 0 },
        { volume: 2 },
        { voiceMinimum: 101 },
        { voice: "none" },
        { interface: "red" },
      ])
        await fails("compose_page", { ...next, fields: { alerts } });
      const input = { name: "Luna", message: "{score} on air", amount: 25 };
      const direct = await read("preview_request", {
        ...next,
        input: { kind: "message", ...input },
      });
      const sample = await read("preview_donation", { ...next, ...input });
      assert.deepEqual(sample.scenario, direct.scenario);
      assert.deepEqual(
        validateScenario(sample.scenario).stages[1].layers.slice(0, 1),
        messageArt,
      );
      assert.deepEqual(sample.donation, direct.donation);
      assert.deepEqual(direct.donation, {
        name: "Luna",
        amount: 25,
        heading: "Luna · 25 test CKB",
        lines: ["｛score｝ on air"],
        cueSound: "win",
        accent: "#99cc00",
        seconds: 15,
        announcement: {
          text: "Luna, 25 test C K B. {score} on air",
          rate: 1.13,
          volume: 0.66,
        },
      });
      const mid = await read("preview_donation", {
        ...next,
        ...input,
        amount: 4,
        alerts: { voice: "message", showAmount: false },
      });
      const [, card] = validateScenario(mid.scenario).stages;
      assert.equal(card.announcement?.text, input.message);
      assert.deepEqual(mid.donation, {
        name: "Luna",
        amount: null,
        heading: "Luna",
        lines: ["｛score｝ on air"],
        cueSound: "drum",
        accent: "#1144bb",
        seconds: 15,
        announcement: card.announcement,
      });
      const trial = await read("preview_donation", {
        ...next,
        ...input,
        trial: true,
      });
      assert.equal(
        validateScenario(trial.scenario).stages[1].announcement?.text,
        "Test. Luna. {score} on air",
      );
      assert.equal(calls.length, 0);
    },
  );

  await t.test(
    "custom donation presets, picture, melody and thresholds survive partial edits, previews and resets",
    async () => {
      const spec = await read("get_spec");
      const cue = defaultCue();
      assert.deepEqual(spec.alertDesignPresets, alertDesignPresets);
      assert.deepEqual(spec.exampleCue, cue);
      for (const { design } of alertDesignPresets) {
        const preset = await read("compose_page", {
          page,
          fields: { alerts: { design } },
        });
        const sample = await read("preview_donation", {
          ...preset,
          message: "Thanks!",
        });
        const [, card] = validateScenario(sample.scenario).stages;
        assert.ok(
          card.layers.some(
            (l) => l.text === "Thanks!" && l.font === design.font,
          ),
        );
      }

      const design = {
        ...alertDesignPresets[0].design,
        icon: "image",
        asset: "c".repeat(64),
      };
      const variants = [{ minimum: 10, accent: "#fcfc11", sound: "drum" }];
      const original = await read("compose_page", {
        page,
        fields: { alerts: { design, cue, variants, sound: "none" } },
      });
      const changed = await read("compose_page", {
        ...original,
        fields: { alerts: { design: { width: 52, y: 25 } } },
      });
      const settings = PageSchema.parse(changed.page).alerts;
      assert.deepEqual(settings?.design, { ...design, width: 52, y: 25 });
      assert.deepEqual(settings?.cue, cue);
      const one = {
        kind: "message",
        name: "Mira",
        message: "Thanks!",
        amount: 1,
      };
      const sample = await read("preview_request", { ...changed, input: one });
      assert.partialDeepStrictEqual(sample.donation, {
        heading: "Mira · 1 test CKB",
        lines: ["Thanks!"],
        cueSound: "custom",
        cue,
        accent: design.accent,
      });
      const [intro, card] = validateScenario(sample.scenario).stages;
      assert.deepEqual(intro.cue, cue);
      assert.ok(card.layers.some((l) => l.asset === design.asset));
      assert.ok(
        card.layers.some((l) => l.plate && l.size === 52 && l.y === 25),
      );
      const ten = { ...one, amount: 10 };
      const higher = await read("preview_request", { ...changed, input: ten });
      assert.partialDeepStrictEqual(higher.donation, {
        cueSound: "drum",
        accent: "#fcfc11",
      });
      assert.equal(validateScenario(higher.scenario).stages[0].cue, undefined);
      const plan = await read("review_queue", {
        ...changed,
        input: [one, ten],
      });
      assert.ok(Array.isArray(plan.rows));
      assert.partialDeepStrictEqual(plan.rows[0], {
        cueSound: "custom",
        cue,
        longestSeconds: 18,
      });
      assert.equal(plan.rows[1].cueSound, "drum");
      assert.equal(plan.rows[1].cue, undefined);

      const clean = await read("preview_donation", {
        ...changed,
        message: "Thanks!",
        alerts: { design: null, cue: null },
      });
      assert.deepEqual(clean.alerts, {
        ...alertSettings(page),
        sound: "none",
        variants,
      });
      assert.partialDeepStrictEqual(clean.donation, { cueSound: "none" });
      const removeImage = await read("compose_page", {
        ...changed,
        fields: { alerts: { design: { asset: null, icon: "star" } } },
      });
      const star = PageSchema.parse(removeImage.page).alerts;
      assert.equal(star?.design?.asset, undefined);
      assert.equal(star?.design?.icon, "star");
      assert.deepEqual(star?.cue, cue);
      for (const alerts of [
        { design: { asset: null } },
        { design: { width: 101 } },
        { cue: { ...cue, steps: [0] } },
        { cue: { ...cue, bpm: 99 } },
        { cue: { steps: [3] } },
      ])
        await fails("compose_page", { ...changed, fields: { alerts } });

      const patch = (scenario: unknown, cue: unknown) =>
        read("patch_scenario", {
          scenario,
          operations: [{ op: "stage", stageId: intro.id, fields: { cue } }],
        });
      const silence = await patch(sample.scenario, null);
      assert.equal(validateScenario(silence.scenario).stages[0].cue, undefined);
      assert.deepEqual(
        (await patch(silence.scenario, cue)).scenario,
        sample.scenario,
      );
      assert.equal(calls.length, 0);
    },
  );

  await t.test(
    "donation previews enforce the message offer, voice threshold and spam filter without speaking",
    async () => {
      const edited = await read("compose_page", {
        page,
        fields: { alerts: { voiceMinimum: 5 } },
        offers: [{ kind: "message", amount: 3 }],
      });
      for (const [overrides, reason] of [
        [{}, "below_minimum"],
        [{ amount: 7, message: "https://radio.example/" }, "filtered"],
        [{ amount: 7, name: "zzzzzzzz" }, "filtered"],
        [{ amount: 7, alerts: { voice: "off" } }, "disabled"],
      ] as const) {
        const sample = await call("preview_donation", {
          ...edited,
          message: "Hi",
          audio: true,
          ...overrides,
        });
        assert(!sample.isError && sample.structuredContent);
        assert.equal(sample.content.length, 1);
        assert.equal(
          validateScenario(sample.structuredContent.scenario).stages[1]
            .announcement,
          undefined,
        );
        assert.deepEqual(sample.structuredContent.audio, { status: "silent" });
        assert.equal(
          (sample.structuredContent.donation as { silentReason: string })
            .silentReason,
          reason,
        );
      }
      const disabled = await read("compose_page", {
        page,
        offers: [{ kind: "message", enabled: false }],
      });
      await fails("preview_donation", { ...disabled, message: "Hello" });
      for (const edit of [
        { message: "" },
        { amount: 2 },
        { amount: 101 },
        { kind: "sponsor" },
        { alerts: { volume: 0 } },
        { audio: "yes" },
        { send: true },
      ])
        await fails("preview_donation", { ...edited, message: "Hi", ...edit });
      assert.equal(calls.length, 0);
    },
  );

  await t.test(
    "an explicit local voice preview returns PCM audio or a documented fallback on unsupported systems",
    async () => {
      const args = {
        name: "Мира",
        message: "Спасибо!",
        amount: 7,
        alerts: { volume: 0.4 },
      };
      const quiet = await call("preview_donation", args);
      assert.deepEqual(quiet.structuredContent?.audio, {
        status: "not_requested",
      });
      assert.equal(quiet.content.length, 1);
      const sample = await call("preview_donation", { ...args, audio: true });
      assert(!sample.isError && sample.structuredContent);
      assert.deepEqual(
        sample.structuredContent.donation,
        quiet.structuredContent?.donation,
      );
      const audio = sample.structuredContent.audio as {
        status: string;
        durationMs?: number;
      };
      if (audio.status === "unavailable") {
        assert.equal(sample.content.length, 1);
        assert.match(JSON.stringify(audio), /Local speech/);
      } else {
        assert.equal(audio.status, "ready");
        const clip = sample.content[1];
        assert.equal(clip.type, "audio");
        assert.equal(clip.mimeType, "audio/wav");
        const samples = pcmSamples(Buffer.from(clip.data, "base64"));
        assert.equal(
          audio.durationMs,
          Math.ceil((samples.length * 1000) / 22050),
        );
        assert(samples.some((value) => Math.abs(value) > 32));
        assert(
          samples.every((value) => Math.abs(value) <= Math.ceil(32768 * 0.4)),
        );
      }
      assert.equal(calls.length, 0);
    },
  );

  await t.test(
    "compose and preview a linked challenge, clear it, then preview banner artwork",
    async () => {
      const { examples } = await import("../shared/examples.ts");
      const updated = await read("compose_page", {
        page,
        fields: { challenge: examples[0] },
      });
      const result = await read("preview_request", {
        page: updated.page,
        input: {
          kind: "challenge",
          name: "Tim",
          message: "Try a backflip",
          amount: 1,
        },
      });
      assert.equal(
        validateScenario(result.scenario).stages.length,
        examples[0].stages.length + 2,
      );
      const cleared = await read("compose_page", {
        page: updated.page,
        fields: { challenge: null },
      });
      assert.deepEqual(cleared.page, page);
      const banner = { asset: "d".repeat(64), placement: "upper" };
      const spot = await read("preview_request", {
        page,
        input: {
          kind: "sponsor",
          name: "Orbit",
          message: "",
          amount: 5,
          banner,
          requireObs: true,
        },
      });
      assert.equal(spot.requiredStreamMs, 11250);
      assert.deepEqual(
        validateScenario(spot.scenario).stages.at(-1)?.banner,
        banner,
      );
    },
  );
  await t.test(
    "all designer presets, partial edits, media removal, custom masks and ordering round trip offline",
    async () => {
      assert.deepEqual((await read("get_spec")).pagePresets, styles);
      assert.deepEqual(
        await read("compose_page", { fields: { name: page.name } }),
        { page },
      );
      for (const [preset, style] of Object.entries(styles)) {
        const customMasks = [{ ...masks[0], name: "Visor 2" }];
        const order = [...kinds].reverse();
        const edit = await read("compose_page", {
          page: { ...page, avatar: "b".repeat(64), cover: "a".repeat(64) },
          preset,
          fields: {
            headline: "DJ set",
            accent: "#f98822",
            customMasks,
            avatar: null,
            cover: null,
          },
          offers: [
            { kind: "message", enabled: false },
            { kind: "music", label: "Request a tune", amount: 4 },
          ],
          order,
        });
        const expected = {
          ...page,
          ...style,
          headline: "DJ set",
          accent: "#f98822",
          customMasks,
          offers: page.offers
            .map((o) =>
              o.kind === "message"
                ? { ...o, enabled: false }
                : o.kind === "music"
                  ? { ...o, label: "Request a tune", amount: 4 }
                  : o,
            )
            .reverse(),
        };
        assert.deepEqual(edit.page, JSON.parse(JSON.stringify(expected)));
        const stats = await read("validate_page", edit);
        assert.deepEqual(
          stats.enabled,
          expected.offers.filter((o) => o.enabled),
        );
        assert.deepEqual(stats.masks, [...masks.map((m) => m.name), "Visor 2"]);
        const { scenario } = await read("preview_request", {
          ...edit,
          input: {
            kind: "mask",
            name: "Guest",
            source: "Visor 2",
            amount: 1,
            message: "",
          },
        });
        assert.deepEqual(
          validateScenario(scenario).stages.at(-1)?.mask,
          JSON.parse(JSON.stringify(masks[0].mask)),
        );
      }
      assert.equal(calls.length, 0);
    },
  );
  await t.test(
    "bad offer merges, duplicate masks, bad prices and disabled choices fail before any HTTP request",
    async () => {
      for (const args of [
        { preset: "Unknown" },
        { fields: { accent: "red" } },
        { fields: { customMasks: [masks[0]] } },
        {
          offers: [
            { kind: "message", amount: 1 },
            { kind: "message", amount: 4 },
          ],
        },
        { offers: [{ kind: "video", amount: 101 }] },
        { offers: [{ kind: "mask", amount: -1 }] },
        { offers: [{ kind: "sponsor", seconds: 91 }] },
        { order: [...kinds.slice(0, 5), "video"] },
        { fields: { offers: [] } },
      ])
        await fails("compose_page", { page, ...args });
      const hidden = await read("compose_page", {
        page,
        offers: [{ kind: "message", enabled: false }],
      });
      await fails("preview_request", {
        ...hidden,
        input: { kind: "message", name: "A", amount: 1, message: "Hello" },
      });
      for (const input of [
        { kind: "sponsor", amount: 4 },
        { kind: "message", amount: 1, requireObs: true },
        { kind: "mask", source: "Missing", amount: 0 },
        { kind: "video", source: "https://example.org", amount: 0 },
        { kind: "music", source: "https://youtu.be/M7lc1UVf-VE", amount: 1 },
        { kind: "challenge", message: "", amount: 1 },
      ])
        await fails("preview_request", {
          page,
          input: { name: "Guest", message: "Encore", ...input },
        });
      await fails("get_page", { handle: "/path" });
      await fails("submit_page_draft", { page, publish: true });
      for (const name of ["validate_page", "submit_page_draft"]) {
        await fails(name, { page: { ...page, offers: page.offers.slice(1) } });
        await fails(name, { page: { ...page, headline: "<page>" } });
      }
      assert.equal(calls.length, 0);
    },
  );
  await t.test(
    "all six request types generate editable scenarios without a queue, payment or media call",
    async () => {
      for (const { kind, amount } of page.offers) {
        const source =
          kind === "video"
            ? "https://youtu.be/M7lc1UVf-VE?t=24"
            : kind === "music"
              ? "https://radio.example/live"
              : kind === "mask"
                ? masks[0].name
                : undefined;
        const data = await read("preview_request", {
          page,
          input: { kind, amount, source, name: "Guest", message: "On air" },
        });
        const scenario = validateScenario(data.scenario);
        const last = scenario.stages.at(-1);
        assert.ok(last);
        if (kind === "video") assert.equal(last.video?.start, 24);
        if (kind === "music")
          assert.equal(last.music?.tracks[0].stream, source);
        if (kind === "mask") assert.ok(last.mask);
        const events = [
          { type: "timeout" },
          ...(kind === "challenge" ? [{ type: "choose", index: 0 }] : []),
          { type: "timeout" },
        ];
        const { simulation } = await read("dry_run", { scenario, events });
        assert.equal((simulation as { outcome: string }).outcome, "win");
      }
      assert.equal(calls.length, 0);
    },
  );
  await t.test(
    "local public reads and unpublished draft saves use fixed endpoints, reject redirects and never retry writes",
    async () => {
      response = { handle: "overnight", revision: 2, page };
      const data = await read("get_page", { handle: "Overnight" });
      assert.deepEqual(data, response);
      const edited = PageSchema.parse(
        (
          await read("compose_page", {
            page: data.page,
            fields: { name: "After hours" },
          })
        ).page,
      );
      const id = crypto.randomUUID();
      response = { id };
      assert.deepEqual(await read("submit_page_draft", { page: edited }), {
        id,
        url: `${origin}/#page-draft/${id}`,
        published: false,
      });
      assert.deepEqual(calls, [
        {
          path: "/api/channel/overnight",
          method: "GET",
          origin: undefined,
          body: null,
        },
        {
          path: "/api/page-draft",
          method: "POST",
          origin,
          body: { page: edited },
        },
      ]);
      for (status of [200, 307, 503]) {
        response = { id: "dummy response text" };
        await fails("submit_page_draft", { page });
        await fails("get_page", { handle: "overnight" });
      }
      status = 200;
      response = { handle: "other", revision: 2, page };
      await fails("get_page", { handle: "overnight" });
      response = { id, extra: "x".repeat(5000) };
      await fails("submit_page_draft", { page });
      assert.equal(calls.length, 10);
    },
  );
});
