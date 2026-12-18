import { z } from "zod";
import { alertSettings } from "./alerts.ts";
import type { AlertCue } from "./alertCue.ts";
import { alertBounds, resolveAlertDesign } from "./alertDesign.ts";
import { operation, type CallApi } from "./assistOperation.ts";
import { placements } from "./banner.ts";
import { listingIssue, PackInputSchema, type PackInput } from "./catalog.ts";
import {
  Handle,
  names,
  PageSchema,
  type Channel,
  type Page,
} from "./channel.ts";
import { ScenarioSchema, validateScenario, type Scenario } from "./scenario.ts";

type Facts = [string, string][];
const id = z.uuid().toLowerCase();
const selected = z.strictObject({ handle: Handle, id });
const draft = z.strictObject({
  scenario: ScenarioSchema,
  listing: PackInputSchema.optional(),
});
const summary = z.object({
  id,
  name: ScenarioSchema.shape.name,
  created: z.iso.datetime({ offset: true }),
  source: z.enum(["studio", "mcp"]),
  listing: z.boolean(),
});

function bounded<T>(value: T): T {
  if (new TextEncoder().encode(JSON.stringify(value)).length > 120 * 1024)
    throw Error("This draft exceeds 120 KiB. Reduce its size in Studio first.");
  return value;
}

async function library(api: CallApi) {
  return z
    .array(summary)
    .max(100)
    .parse(await api("drafts"));
}

function scenarioFacts(scenario: Scenario, listing?: PackInput) {
  validateScenario(scenario);
  const facts: Facts = [
    ["Scenario", scenario.name],
    ["Description", scenario.description],
  ];
  if (listing) {
    const problem = listingIssue(scenario, listing);
    if (problem) throw Error(problem);
    facts.push(
      [
        "Proposed listing",
        `${listing.name} · ${listing.author} · ${listing.price} test CKB`,
      ],
      ["Listing text", listing.description],
    );
  }
  for (const [i, stage] of scenario.stages.entries()) {
    const media = [
      stage.video && `YouTube ${stage.video.youtube}`,
      stage.mask && "face mask",
      stage.banner && "sponsor banner",
      stage.speak && "speech",
      stage.cue && cueText(stage.cue),
      ...(stage.music?.tracks.map((track) => track.title) ?? []),
    ].filter(Boolean);
    facts.push([
      `Scene ${i + 1}`,
      [
        stage.title,
        stage.mode,
        `${stage.seconds}s`,
        `${stage.layers.length} ${stage.layers.length === 1 ? "layer" : "layers"}`,
        ...media,
      ].join(" · "),
    ]);
    for (const track of stage.music?.tracks ?? [])
      if (track.stream) facts.push(["Audio link", track.stream]);
  }
  return facts;
}

function offerText(offer: Page["offers"][number]) {
  const price = !offer.amount
    ? "Free"
    : `${offer.kind === "sponsor" ? "" : "From "}${offer.amount} test CKB`;
  return `${offer.enabled ? "On" : "Off"} · ${offer.label} · ${price} · ${offer.seconds}s`;
}

function cueText(cue: AlertCue) {
  const notes = ["rest", "C", "D", "E", "F", "G", "A", "B", "C6"];
  return [
    cue.instrument,
    cue.steps.map((i) => notes[i]).join(" "),
    `${cue.bpm} BPM`,
    `${Math.round(cue.volume * 100)}% volume`,
  ].join(" · ");
}

function alertFacts(page: Page) {
  const { design, cue, ...settings } = alertSettings(page);
  if (!design) return { cue, settings };
  const d = resolveAlertDesign(page);
  const { x, y } = alertBounds(d);
  return {
    settings,
    cue,
    card: [
      d.finish,
      d.shape,
      `${d.width}% wide`,
      `center ${Math.round(x)}%, ${Math.round(y)}%`,
      `radius ${d.radius}`,
      `${d.background} at ${Math.round(d.opacity * 100)}%`,
      `border ${d.border} ${d.outline}`,
      `accent ${d.accent}`,
      `icon ${d.icon}`,
      d.motion,
    ].join(" · "),
    text: `${d.font} · ${d.fontSize}% · weight ${d.weight} · ${d.ink}`,
    iconSize: d.iconSize,
    asset: d.asset,
  };
}

function alertText(settings: ReturnType<typeof alertSettings>) {
  const {
    voice,
    voiceMinimum,
    showAmount,
    skipSpam,
    volume,
    rate,
    sound,
    variants,
  } = settings;
  return [
    voice === "off"
      ? "Voice off"
      : `${voice === "full" ? "Full reading" : "Message only"} from ${voiceMinimum ?? 0} test CKB`,
    showAmount ? "show amount" : "hide amount",
    skipSpam === false ? "voice filter off" : "skip spam when reading",
    sound,
    `${Math.round(volume * 100)}% volume`,
    `${rate}× speed`,
    ...(variants ?? []).map(
      (v) => `from ${v.minimum} test CKB · ${v.accent} · ${v.sound}`,
    ),
  ].join(" · ");
}

// Compare offers by request type so a reorder never looks like a price change.
// Without a live page this doubles as the disclosure for reading a draft.
function pageFacts(page: Page, live?: Page) {
  const facts: Facts = [];
  function field<T>(
    label: string,
    before: T | undefined,
    after: T | undefined,
    format: (value: T) => string = String,
  ) {
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    const show = (v: T | undefined) =>
      v === undefined ? "None" : format(v) || "None";
    const from = show(before),
      to = show(after);
    facts.push([
      label,
      !live ? to : from === to ? `Updated · ${to}` : `${from} → ${to}`,
    ]);
  }
  field("New requests", live && !!live.paused, !!page.paused, (paused) =>
    paused ? "Paused" : "Open",
  );
  const order = (value: Page) =>
    value.offers.map((o) => names[o.kind]).join(", ");
  field("Request order", live && order(live), order(page));
  for (const offer of page.offers)
    field(
      names[offer.kind],
      live?.offers.find((o) => o.kind === offer.kind),
      offer,
      offerText,
    );
  const profile = {
    name: "Name",
    headline: "Headline",
    bio: "Bio",
    button: "Button",
    thanks: "Thank you",
    placeholder: "Message hint",
    rules: "Rules",
    background: "Background",
    surface: "Card color",
    ink: "Text color",
    accent: "Accent",
    font: "Font",
    layout: "Layout",
    radius: "Corner radius",
    pattern: "Pattern",
    avatar: "Avatar",
    cover: "Cover",
  };
  for (const key of Object.keys(profile) as (keyof typeof profile)[])
    field(profile[key], live?.[key], page[key]);
  const positions = (p: Page) =>
    p.bannerSlots?.map((key) => placements[key].label).join(", ") ?? "All";
  field("Banner positions", live && positions(live), positions(page));
  const previous = live && alertFacts(live);
  const proposed = alertFacts(page);
  field("Message alerts", previous?.settings, proposed.settings, alertText);
  field("Message melody", previous?.cue, proposed.cue, cueText);
  field("Alert card", previous?.card, proposed.card);
  field("Alert text", previous?.text, proposed.text);
  field(
    "Alert icon size",
    previous?.iconSize,
    proposed.iconSize,
    (size) => `${size}%`,
  );
  field("Alert image", previous?.asset, proposed.asset);
  field("Message artwork", live?.messageArt, page.messageArt, (layers) =>
    layers.map((layer) => layer.text || layer.kind).join(", "),
  );
  field("Custom masks", live?.customMasks, page.customMasks, (items) =>
    items.map((item) => item.name).join(", "),
  );
  field("Challenge", live?.challenge, page.challenge, (s) => s.name);
  if (
    page.challenge &&
    JSON.stringify(live?.challenge) !== JSON.stringify(page.challenge)
  )
    facts.push(...scenarioFacts(page.challenge));
  return facts;
}

async function pageDraft(api: CallApi, id: string) {
  return PageSchema.parse(await api(`page-draft/${id}`));
}

export const authorOps = {
  list_private_drafts: operation(
    z.strictObject({
      handle: Handle,
      offset: z.int().min(0).max(99).optional(),
      limit: z.int().min(1).max(100).optional(),
    }),
    {
      role: "owner",
      description:
        "Ask to read private scenario names, IDs, dates, sources and listing flags. Newest first, 20 by default. Use nextOffset to continue through the 100 most recent drafts.",
      async review({ handle, offset = 0, limit = 20 }, api) {
        const rows = await library(api);
        const drafts = rows.slice(offset, offset + limit);
        const end = offset + drafts.length;
        return {
          title: "Share your private draft list?",
          detail: `Share ${drafts.length} of ${rows.length} recent entries from @${handle} with the assistant. Each entry includes the name, ID, save date, source and listing status. Scenario contents stay private.`,
          facts: drafts.map((row): [string, string] => [
            row.name,
            [row.created, row.source, row.listing && "Listing", row.id]
              .filter(Boolean)
              .join(" · "),
          ]),
          confirm: "Share list",
          run: async () => ({
            handle,
            drafts,
            total: rows.length,
            nextOffset: end < rows.length ? end : null,
          }),
        };
      },
    },
  ),
  get_private_draft: operation(selected, {
    role: "owner",
    description:
      "Ask to read one full private scenario and any proposed listing. Select an ID from list_private_drafts. Edit with patch_scenario and save a new copy with submit_private_draft.",
    async review({ handle, id }, api) {
      // The detail endpoint also accepts guest review links. Require a match in
      // the signed-in library before fetching or disclosing a private snapshot.
      const row = (await library(api)).find((item) => item.id === id);
      if (!row)
        throw Error(
          "Select a draft from this channel’s recent private drafts.",
        );
      const { scenario, listing } = draft.parse(
        await api(`draft/${id}?review=1`),
      );
      if (row.name !== scenario.name || row.listing !== !!listing)
        throw Error(
          "The selected draft does not match the library. Refresh the list.",
        );
      const result = bounded({
        handle,
        id,
        scenario,
        ...(listing && { listing }),
      });
      return {
        title: "Share this private scenario?",
        detail: `The assistant will receive the complete @${handle} draft, including every layer, rule, media link, image ID and any listing settings.`,
        facts: [
          ["Draft", id],
          ["Saved", row.created],
          ...scenarioFacts(scenario, listing),
        ],
        previewScenario: structuredClone(scenario),
        confirm: "Share draft",
        run: async () => result,
      };
    },
  }),
  submit_private_draft: operation(draft.extend({ handle: Handle }), {
    role: "owner",
    description:
      "Ask to save a new private scenario in the signed-in creator’s Studio. Include matching listing settings from prepare_listing if needed. This never publishes, overwrites or starts a show.",
    async review({ handle, scenario, listing }, api) {
      const body = bounded({
        handle,
        source: "mcp",
        scenario,
        ...(listing && { listing }),
      });
      return {
        title: "Save a private scenario?",
        detail: `Add a new copy to @${handle}’s Studio. Existing drafts and the public channel stay unchanged. The assistant receives the new draft ID.`,
        facts: scenarioFacts(scenario, listing),
        previewScenario: structuredClone(scenario),
        confirm: "Save private draft",
        async run() {
          const saved = z
            .object({ id, listing: z.literal(true).optional() })
            .parse(await api("draft", body));
          if (!!saved.listing !== !!listing)
            throw Error(
              "Check the saved listing settings in Studio before trying again.",
            );
          return {
            handle,
            id: saved.id,
            source: body.source,
            listing: !!saved.listing,
            published: false,
          };
        },
      };
    },
  }),
  get_page_draft: operation(selected, {
    role: "owner",
    description:
      "Ask to read a complete donation page draft by the ID from submit_page_draft. Review links can come from any creator. Publishing is a separate action.",
    async review({ handle, id }, api) {
      const page = await pageDraft(api, id);
      const result = bounded({ handle, id, page });
      return {
        title: "Share this page draft?",
        detail:
          "The assistant will receive the full draft, including disabled offers, custom masks, image IDs and any challenge with its media links. Your public page stays unchanged.",
        facts: [["Draft", id], ...pageFacts(page)],
        previewPage: structuredClone(page),
        confirm: "Share page draft",
        run: async () => result,
      };
    },
  }),
  publish_page_draft: operation(
    selected.extend({ revision: z.int().positive() }),
    {
      role: "owner",
      description:
        "Ask to replace the entire public donation page with a saved page draft. Use its submit_page_draft ID and the current revision from get_page. Review all changes in the browser.",
      async review({ handle, id, revision }, api) {
        const channel = await api<Channel | null>("account");
        if (channel?.handle !== handle || channel.revision !== revision)
          throw Error(
            "The channel or page revision changed. Get the current page and review the draft again.",
          );
        const page = await pageDraft(api, id);
        const body = bounded({ handle, page, revision });
        const changes = pageFacts(page, PageSchema.parse(channel.page));
        if (!changes.length)
          throw Error("This draft already matches your published page.");
        return {
          title: `Publish this page for @${handle}?`,
          detail:
            "This replaces your public donation page immediately. Anyone can read the entire page, including disabled offers, images and challenge media links. The assistant receives the new revision.",
          facts: [
            ["Draft", id],
            ["Current revision", String(revision)],
            ...changes,
          ],
          previewPage: structuredClone(page),
          confirm: "Publish page",
          next: { label: "View page", href: `#p/${handle}` },
          async run() {
            // The server compares handle and revision during the write. Send
            // the reviewed snapshot even if a different tab opened another draft.
            const saved = await api<Channel>("account/page", body);
            if (saved.handle !== handle || saved.revision !== revision + 1)
              throw Error(
                "Could not confirm publication. Check your page before trying again.",
              );
            return { handle, id, revision: saved.revision, published: true };
          },
        };
      },
    },
  ),
};
