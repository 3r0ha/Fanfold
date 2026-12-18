import { isTip, alertSettings, alertVariant, announcement } from "./alerts.ts";
import { PARTNER_CUE_SECONDS } from "./partners.ts";
import { alertBounds, resolveAlertDesign } from "./alertDesign.ts";
import {
  checkRequest,
  names,
  PageSchema,
  RequestSchema,
  type Kind,
  type Page,
  type Ticket,
} from "./channel.ts";
import { routeChallenge } from "./challenge.ts";
import { masks } from "./masks.ts";
import { tracks } from "./music.ts";
import {
  validateScenario,
  type Layer,
  type Stage,
  type Scenario,
} from "./scenario.ts";
import { parseVideo } from "./video.ts";

// In an Art text layer, ASCII braces mark substitutions. Keep viewer copy
// literal even after a producer adds variables in the editor.
function literal(text: string) {
  return text.replaceAll("{", "｛").replaceAll("}", "｝");
}

function luminance(color: string) {
  const [r, g, b] = [1, 3, 5]
    .map((i) => Number.parseInt(color.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function inkOn(background: string, ink: string) {
  const a = luminance(background) + 0.05,
    b = luminance(ink) + 0.05;
  if (Math.max(a, b) / Math.min(a, b) >= 4.5) return ink;
  return a > 0.229 ? "#000000" : "#ffffff";
}

// Each Art layer is limited to 72 UTF-16 units. Balance long lines at
// whitespace, keeping emoji clusters intact and CJK without spaces legible.
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
function rows(text: string) {
  const result: string[] = [];
  let rest = text;
  while (rest.length > 0) {
    const parts = Array.from(graphemes.segment(rest), (p) => p.segment);
    const goal = Math.ceil(parts.length / Math.ceil(parts.length / 32));
    const max = Math.min(32, goal + 4);
    let cut = 0,
      space = 0;
    for (const part of parts.slice(0, max)) {
      if (cut + part.length > 72) break;
      cut += part.length;
      if (/^\s/u.test(part)) space = cut;
    }
    if (cut === 0) throw Error("Use shorter character combinations.");
    if (cut < rest.length) {
      // Prefer a complete word even when the next line will be a little wider.
      if (space >= Math.min(14, cut * 0.65)) cut = space;
      else
        cut = Math.min(
          cut,
          parts.slice(0, goal).reduce((n, p) => n + p.length, 0),
        );
    }
    result.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  return result;
}

function width(text: string) {
  let em = 0;
  for (const { segment } of graphemes.segment(text)) {
    em += /^[a-z0-9 .,!?']$/.test(segment)
      ? 0.69
      : /^[A-Z\p{Script=Cyrillic}]$/u.test(segment)
        ? 0.86
        : 1.13;
  }
  return em;
}

function shape(
  kind: Layer["kind"],
  x: number,
  y: number,
  size: number,
  color: string,
  extra: Partial<Layer> = {},
): Layer {
  return { kind, x, y, size, color, ...extra };
}

// Keep the generated layers self-contained. OBS and replays use this exact
// snapshot, even after the channel owner changes fonts or replaces the icon.
function customAlert(
  page: Page,
  heading: string,
  body: string,
  clock: boolean,
  senderLength: number,
  variantAccent?: string,
): Layer[] {
  const d = resolveAlertDesign(page);
  const lines = rows(body);
  const styled = d.finish !== "plain";
  const stretch = styled ? 1 + Math.min(0.69, (lines.length - 1) * 0.23) : 1;
  const { x, y, width: w, height: h } = alertBounds(d, stretch);
  const layers: Layer[] = clock ? [] : [...(page.messageArt ?? [])];
  const accent = variantAccent ?? d.accent;

  const clear = d.shape === "clear" || d.opacity === 0;
  const visible = (color: string) =>
    clear || d.opacity < 0.9 ? color : inkOn(d.background, color);
  if (!clear) {
    layers.push(
      shape("box", x, y, w, d.background, {
        ...(styled && { finish: d.finish }),
        plate: {
          ...(styled && { tint: accent }),
          ...(stretch > 1 && { stretch }),
          radius: d.shape === "pill" ? 50 : d.radius,
          ticket: d.shape === "ticket",
        },
        stroke: d.border,
        outline: d.outline,
        opacity: Math.max(0.05, d.opacity),
      }),
    );
  }
  const hasIcon = d.icon !== "none";
  const textX = x + (hasIcon ? w * (styled ? 0.089 : 0.108) : 0);
  const pad = d.shape === "pill" || d.radius > 24 ? 0.095 : 0.063;
  const textWidth =
    w *
    (1 -
      2 * (styled ? (d.shape === "pill" ? 0.076 : 0.049) : pad) -
      (hasIcon ? (styled ? 0.178 : 0.216) : 0));
  const text = (
    line: string,
    top: number,
    height: number,
    base: number,
    color: string,
    credit = false,
  ) => {
    layers.push(
      shape(
        "text",
        textX,
        top,
        Math.max(1, (base * w * d.fontSize) / 100),
        color,
        {
          ...(styled && { finish: d.finish }),
          fit: {
            width: textWidth,
            height,
            ...(styled && d.finish !== "caption" && { align: "left" as const }),
            ...(styled &&
              credit && { credit: { senderLength, tint: visible(accent) } }),
          },
          font: d.font,
          weight: d.weight,
          tracking: -0.02,
          stroke: clear ? d.border : 0,
          outline: d.outline,
          text: literal(line),
        },
      ),
    );
  };
  const headingHeight = styled ? (0.326 * h) / stretch : 0.236 * h;
  const headingY = styled ? y - h / 2 + (0.303 * h) / stretch : y - 0.284 * h;
  text(
    heading,
    headingY,
    headingHeight,
    styled ? 0.064 : 0.043,
    visible(styled ? d.ink : accent),
    true,
  );
  const copyY = styled ? y - h / 2 + (0.705 * h) / stretch : y + 0.127 * h;
  const pitch = styled
    ? (h - (0.55 * h) / stretch) / lines.length
    : (0.557 * h) / lines.length;
  const center = copyY + (styled ? 0.5 * h * (1 - 1 / stretch) : 0);
  for (const [i, line] of lines.entries()) {
    text(
      line,
      center + (i - (lines.length - 1) / 2) * pitch,
      pitch * 0.97,
      styled ? 0.058 : 0.078,
      visible(d.ink),
    );
  }
  if (d.icon !== "none") {
    const cx = x - w * (styled ? 0.388 : 0.35);
    // Scale only the emblem inside its slot. Changing images must not
    // move the credit, alter line breaks or resize the countdown.
    const iconWidth = (w * d.iconSize) / 100;
    if (clock) {
      layers.push(
        shape("timer", cx, y, w * 0.052, visible(accent), {
          font: "mono",
          weight: 800,
          fit: { width: w * 0.198, height: h * 0.56 },
          stroke: clear ? d.border : 0,
          outline: d.outline,
        }),
      );
    } else if (d.icon === "image") {
      layers.push(
        shape(
          "box",
          cx,
          y,
          iconWidth * (d.motion === "spin" ? 0.15 : 0.192),
          accent,
          {
            asset: d.asset,
            motion: d.motion,
          },
        ),
      );
    } else {
      layers.push(
        shape(d.icon, cx, y, iconWidth * (styled ? 0.176 : 0.149), accent, {
          motion: d.motion,
          ...(styled && { finish: d.finish }),
        }),
      );
    }
  }
  return layers;
}

// A horizontal ticket is made of overlapping square primitives, so the
// show remains editable in Studio and the upper frame stays clear for faces.
function ticketArt(
  page: Page,
  kind: Exclude<Kind, "video" | "mask" | "message">,
  heading: string,
  body: string,
  clock = false,
): Layer[] {
  const { surface, background, accent, font } = page;
  const ink = inkOn(surface, page.ink),
    print = inkOn(accent, page.ink);
  const layers: Layer[] = [];
  const lines = rows(body);
  const text = (
    line: string,
    y: number,
    size: number,
    color: string,
    weight: number,
  ) => {
    layers.push(
      shape(
        "text",
        58,
        y,
        Math.max(1, Math.min(size, 56 / width(line))),
        color,
        {
          font,
          weight,
          stroke: 0,
          tracking: -0.02,
          text: literal(line),
        },
      ),
    );
  };
  // Nine foreground primitives, one text layer per line, four for shadow.
  if (layers.length + lines.length + 13 <= 23)
    for (const x of [30, 48, 66, 79])
      layers.push(shape("box", x + 0.5, 75.2, 22, background));
  for (const x of [30, 48, 66, 79])
    layers.push(shape("box", x, 74, 22, surface));
  layers.push(shape("line", 58, 60, 62, accent));
  text(heading, 60, 3.18, print, 750);
  const pitch = 26 / lines.length;
  for (const [i, line] of lines.entries()) {
    text(
      line,
      77 + (i - (lines.length - 1) / 2) * pitch,
      Math.min(7.5, pitch * 0.405),
      ink,
      850,
    );
  }
  const disk = (size: number, color: string) =>
    shape("disc", 17, 74, size, color);
  layers.push(disk(24.5, background));
  if (clock) {
    layers.push(
      shape("burst", 17, 74, 23, accent, { motion: "spin" }),
      shape("timer", 17, 74, 4.4, print, { font: "mono", stroke: 0 }),
    );
  } else if (kind === "music") {
    layers.push(
      ...[22, 18, 14].map((size) =>
        shape("ring", 17, 74, size, surface, { opacity: 0.28 }),
      ),
      disk(11, accent),
      shape("star", 17, 74, 9, print, { motion: "spin" }),
      disk(2, accent),
    );
  } else {
    layers.push(disk(22, accent));
    if (kind === "sponsor") {
      layers.push(
        shape("ring", 17, 74, 19, print),
        shape("star", 17, 74, 13, print, { motion: "spin" }),
      );
    } else {
      layers.push(
        shape("star", 17, 74, 13, print, { motion: "pulse", rotation: -12 }),
      );
    }
  }
  return layers;
}

function attachMedia(stage: Stage, ticket: Ticket, page: Page) {
  const { kind, source } = ticket.input;
  if (!source) return;
  if (kind === "video") {
    stage.video = { ...parseVideo(source), muted: true };
  } else if (kind === "mask") {
    const preset = [...masks, ...page.customMasks].find(
      (p) => p.name === source,
    );
    if (!preset?.mask.parts.length)
      throw Error("Choose a mask with at least one part.");
    stage.mask = preset.mask;
  } else if (kind === "music") {
    // A ticket ID authorizes its holder to follow a private request.
    // Never reuse it in a public scenario or track ID.
    const track = tracks.find((t) => t.id === source) ?? {
      id: `stream-${crypto.randomUUID()}`,
      title: "Live audio",
      seconds: 180,
      stream: source,
    };
    stage.music = { tracks: [track], volume: 0.45, offset: 0 };
  }
}

export function buildRequest(ticket: Ticket, page: Page): Scenario {
  const channel = PageSchema.parse(page);
  const input = RequestSchema.parse(ticket.input);
  const { kind, name, message } = input;
  const offer = checkRequest(channel, input);
  if (ticket.seconds !== offer.seconds)
    throw Error("The request length changed. Resubmit for approval.");
  const variant = alertVariant(channel, input);
  const accent =
    variant?.accent ??
    (isTip(kind) ? channel.alerts?.design?.accent : undefined);
  const config = accent ? { ...channel, accent } : channel;
  const challenge = kind === "challenge";
  const title = `${names[kind]} · ${name}`;
  const alerts = alertSettings(config);
  const display: Stage = {
    id: "show",
    mode: "win",
    title: challenge ? "Challenge complete" : offer.label,
    prompt: input.banner ? title : message || title,
    seconds: ticket.seconds,
    target: 1,
    choices: [],
    sound: "none",
    layers: [],
  };
  const cue: Stage = {
    id: "cue",
    mode: "timer",
    seconds: kind === "sponsor" ? PARTNER_CUE_SECONDS : 3,
    target: 1,
    sound: kind === "sponsor" ? "pluck" : (variant?.sound ?? alerts.sound),
    ...(isTip(kind) && !variant && alerts.cue && { cue: alerts.cue }),
    title: "Up next",
    prompt: title,
    choices: [{ label: "Start", to: challenge ? "attempt" : display.id }],
    layers: [],
  };
  if (input.banner) {
    // The supplied artwork is the entire ad. A private note never enters
    // the text layout or speech pipeline, even for the cue.
    display.banner = input.banner;
    cue.title = "Ad break";
    cue.prompt = "An ad is about to play.";
    cue.layers = ticketArt(config, "sponsor", "Up next", "Ad break", true);
    return validateScenario({
      name: title,
      description: "Sponsor spot",
      accent: config.accent,
      stages: [cue, display],
    });
  }
  attachMedia(display, { ...ticket, input }, config);
  if (isTip(kind)) {
    const speech = announcement(config, input, !!ticket.trial);
    if (speech) {
      display.speak = true;
      display.announcement = speech;
    }
  }
  // The amount is the viewer's offer, not a payment receipt. Leave the
  // offer label in the stage title so even a 32-character name fits.
  const amount = ticket.trial
    ? "Test · free"
    : alerts.showAmount && input.amount > 0
      ? `${input.amount} test CKB`
      : "";
  const credit = amount ? `${name} · ${amount}` : name;
  const subject =
    display.music?.tracks[0].title ??
    (kind === "mask" ? input.source : undefined) ??
    offer.label;
  const body = message || subject;
  const heading =
    kind === "sponsor"
      ? `Sponsored by ${name}`
      : challenge
        ? `Completed · ${credit}`
        : credit;
  if (kind === "message" || kind === "video" || kind === "mask") {
    const design =
      kind === "message" ? config : { ...config, messageArt: undefined };
    display.layers = customAlert(
      design,
      heading,
      body,
      false,
      name.length,
      variant?.accent,
    );
    cue.layers = customAlert(
      design,
      heading,
      body,
      true,
      name.length,
      variant?.accent,
    );
  } else {
    display.layers = ticketArt(config, kind, heading, body);
    cue.layers =
      kind === "sponsor"
        ? ticketArt(config, kind, "Sponsored by", name, true)
        : ticketArt(config, kind, credit, body, true);
  }
  if (challenge && config.challenge) {
    const linked = routeChallenge(
      config.challenge,
      input.amount,
      ticket.seconds,
      {
        title: cue.title,
        prompt: message,
        layers: cue.layers,
      },
      { title: display.title, prompt: display.prompt, layers: display.layers },
    );
    linked.stages[0].sound = cue.sound;
    return validateScenario({
      ...linked,
      name: title,
      description: message,
      accent: config.accent,
    });
  }
  const stages = [cue];
  if (challenge) {
    stages.push({
      id: "attempt",
      title: offer.label,
      prompt: message,
      mode: "host",
      seconds: ticket.seconds,
      target: 1,
      choices: [
        { label: "Completed", to: display.id },
        { label: "Pass", to: "pass" },
      ],
      timeout: "pass",
      layers: ticketArt(config, kind, credit, message, true),
      sound: "none",
    });
    stages.push({
      id: "pass",
      title: "Challenge passed over",
      prompt: "This challenge was skipped.",
      mode: "cancel",
      seconds: 4,
      target: 1,
      choices: [],
      layers: ticketArt(config, kind, credit, "Skipped"),
      sound: "none",
    });
  }
  stages.push(display);
  return validateScenario({
    name: title,
    description: message || title,
    accent: config.accent,
    stages,
  });
}
