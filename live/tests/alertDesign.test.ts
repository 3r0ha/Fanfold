import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AlertDesignSchema,
  type AlertDesign,
  alertBounds,
  alertDesignPresets,
  platePath,
  resolveAlertDesign,
} from "../shared/alertDesign.ts";
import { alertSettings } from "../shared/alerts.ts";
import { buildRequest } from "../shared/buildRequest.ts";
import {
  defaultPage,
  PageSchema,
  type Page,
  type Ticket,
} from "../shared/channel.ts";
import { LayerSchema, validateScenario } from "../shared/scenario.ts";
import { messageStage } from "../src/requestReview.ts";

const ticket: Ticket = {
  id: crypto.randomUUID(),
  created: "",
  handle: "studio",
  status: "pending",
  seconds: 15,
  input: { kind: "message", name: "Лера", message: "Трек огонь!", amount: 5 },
};

function pageWith(design: AlertDesign): Page {
  const page = defaultPage("Studio");
  return { ...page, alerts: { ...alertSettings(page), design } };
}

test("default folded alert and saved styles reject invalid geometry, external links and unknown options", () => {
  const page = defaultPage("Studio");
  const original = buildRequest(ticket, page);
  assert.equal(original.stages[1].layers.find((l) => l.plate)?.finish, "fold");
  assert.equal(
    original.stages[1].layers.find((l) => l.kind === "heart")?.motion,
    "pop",
  );
  assert.equal(
    resolveAlertDesign(page).background,
    alertDesignPresets[0].design.background,
  );
  assert.equal(resolveAlertDesign(pageWith({ width: 45 })).finish, "plain");
  for (const design of [
    { width: 0 },
    { shape: "triangle" },
    { opacity: 1.1 },
    { icon: "image" },
    { x: Infinity },
    { ink: "transparent" },
    { fontSize: 299 },
    { border: -1 },
    { asset: "https://example.org/sticker.png" },
    { arbitrary: true },
  ])
    assert.equal(AlertDesignSchema.safeParse(design).success, false);
  assert.equal(
    PageSchema.safeParse(pageWith({ icon: "image" })).success,
    false,
  );
});

test("every preset uses the same scene in previews, the live graphic and the arrival cue", () => {
  for (const { design } of alertDesignPresets) {
    const page = pageWith(design);
    const show = buildRequest(ticket, page);
    const [cue, card] = show.stages;
    const { name, message, amount } = ticket.input;
    assert.deepEqual(card, messageStage(page, name, message, amount, false));
    assert.deepEqual(
      cue.layers.filter((l) => l.kind === "text"),
      card.layers.filter((l) => l.kind === "text"),
    );
    assert.equal(
      cue.layers.some((l) => l.kind === "timer"),
      design.icon !== "none",
    );
    assert.equal(show.accent, design.accent);
    assert.equal(
      card.announcement?.text,
      "Лера, 5 тестовых си кей би. Трек огонь!",
    );
    assert.equal(
      card.layers.some((l) => !!l.plate),
      design.shape !== "clear",
    );
    for (const layer of card.layers.filter((l) => l.kind === "text")) {
      assert.equal(layer.font, design.font);
      assert.equal(layer.weight, design.weight);
      assert.ok(layer.fit);
    }
    assert.deepEqual(validateScenario(JSON.parse(JSON.stringify(show))), show);
  }
});

test("free placement keeps even the largest card inside the frame and leaves room for replay", () => {
  const input = {
    ...ticket.input,
    name: "Ю".repeat(32),
    message: "界".repeat(120),
  };
  for (const x of [0, 50, 100])
    for (const y of [0, 50, 100])
      for (const width of [32, 96]) {
        const d = { x, y, width, fontSize: 150, border: 10 };
        const page = pageWith(d);
        page.messageArt = Array.from({ length: 8 }, () => ({
          kind: "line",
          color: "#dddddd",
          size: 12,
          x: 25,
          y: 30,
        }));
        const bounds = alertBounds(d);
        const [, stage] = buildRequest({ ...ticket, input }, page).stages;
        assert.deepEqual(stage.layers.slice(0, 8), page.messageArt);
        assert.ok(stage.layers.length <= 21);
        assert.ok(bounds.x - width / 2 >= 0 && bounds.x + width / 2 <= 100);
        assert.ok(
          bounds.y - bounds.height / 2 >= 0 &&
            bounds.y + bounds.height / 2 <= 100,
        );
        const card = stage.layers[8];
        assert.equal(card.x, bounds.x);
        assert.equal(card.y, bounds.y);
        assert.equal(card.size, width);
        const lines = stage.layers.filter((l) => l.kind === "text");
        assert.equal(lines[0].text, input.name + " · 5 test CKB");
        assert.equal(
          lines
            .slice(1)
            .map((l) => l.text)
            .join(""),
          input.message,
        );
        let bottom = bounds.y - bounds.height / 2;
        for (const line of lines) {
          assert.ok(line.fit && line.y - line.fit.height / 2 >= bottom);
          bottom = line.y + line.fit.height / 2;
          assert.ok(
            Math.abs(line.x - bounds.x) + line.fit.width / 2 <= width / 2,
          );
        }
        assert.ok(bottom < bounds.y + bounds.height / 2);
      }
});

test("the emblem scales independently without moving the card, countdown or text", () => {
  for (const design of [
    { icon: "image", asset: "c".repeat(64), motion: "spin" },
    { icon: "heart" },
  ] as const) {
    const [cue, full] = buildRequest(ticket, pageWith(design)).stages;
    const [intro, half] = buildRequest(
      ticket,
      pageWith({ ...design, iconSize: 50 }),
    ).stages;
    assert.deepEqual(intro, cue);
    assert.deepEqual(half.layers.slice(0, -1), full.layers.slice(0, -1));
    const a = half.layers.at(-1),
      b = full.layers.at(-1);
    assert.ok(a && b && a.size === b.size / 2);
  }
  assert.equal(AlertDesignSchema.safeParse({ iconSize: 39 }).success, false);
  assert.equal(AlertDesignSchema.safeParse({ iconSize: 101 }).success, false);
});

test("transparent captions retain outlines and can omit the icon and the entire background", () => {
  for (const d of [{ opacity: 0 }, { shape: "clear" as const }]) {
    const page = pageWith({
      ...d,
      outline: "#432102",
      border: 7,
      icon: "none",
      ink: "#efefef",
    });
    const [cue, card] = buildRequest(ticket, page).stages;
    assert.deepEqual(cue.layers, card.layers);
    assert.equal(card.layers.length, 2);
    for (const layer of card.layers) {
      assert.equal(layer.kind, "text");
      assert.equal(layer.outline, "#432102");
      assert.equal(layer.stroke, 7);
    }
    assert.equal(card.layers[1].color, "#efefef");
  }
});

test("amount rules override the accent and sound without replacing the creator's image or revealing hidden amounts", () => {
  const asset = "9a".repeat(32);
  const page = pageWith({
    icon: "image",
    asset,
    motion: "pop",
    shape: "ticket",
    radius: 11,
    background: "#080817",
    accent: "#eeeeee",
    opacity: 0.85,
  });
  page.alerts = {
    ...alertSettings(page),
    showAmount: false,
    variants: [{ minimum: 5, sound: "drum", accent: "#fdcb86" }],
  };
  const {
    stages: [cue, card],
    accent,
  } = buildRequest(ticket, page);
  assert.equal(accent, "#fdcb86");
  assert.equal(cue.sound, "drum");
  assert.equal(card.layers.find((l) => l.kind === "text")?.color, accent);
  assert.equal(card.layers.find((l) => l.kind === "text")?.text, "Лера");
  assert.equal(card.announcement?.text, "Лера. Трек огонь!");
  assert.equal(card.layers.at(-1)?.asset, asset);
  assert.equal(card.layers.at(-1)?.motion, "pop");
  const backdrop = card.layers[0];
  assert.equal(backdrop.opacity, 0.85);
  assert.deepEqual(backdrop.plate, { ticket: true, radius: 11 });
  const path = platePath(100, backdrop.plate!);
  assert.equal(path.match(/a/g)?.length, 2);
  assert.doesNotMatch(path, /NaN|undefined|Infinity/);
  assert.equal(
    LayerSchema.safeParse({ ...backdrop, plate: { radius: -1, ticket: false } })
      .success,
    false,
  );
});

test("long messages use a taller plate and keep the full sender, price and message inside it", () => {
  for (const { design } of alertDesignPresets) {
    const page = pageWith(design);
    for (const name of ["Мира · FM", "Full Width", "雪".repeat(32)]) {
      const message =
        "Привет из Екатеринбурга! Очень нравится этот стрим. Спасибо за сегодняшний эфир и за отличную музыку!";
      const card = messageStage(page, name, message, 1, false);
      assert.ok(card);
      const plate = card.layers.find((l) => l.plate);
      if (plate) assert.ok(plate.plate!.stretch! > 1);
      const copy = card.layers.filter((l) => l.kind === "text");
      assert.equal(copy[0].fit?.credit?.senderLength, name.length);
      assert.equal(copy[0].text, name + " · 1 test CKB");
      assert.equal(
        copy
          .slice(1)
          .map((l) => l.text)
          .join(" "),
        message,
      );
      let bottom = 0;
      for (const line of copy) {
        const half = line.fit!.height / 2;
        assert.ok(line.y - half >= bottom);
        bottom = line.y + half;
      }
      assert.ok(bottom < 100);
    }
  }
});
