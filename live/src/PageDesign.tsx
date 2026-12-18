import { showMarks as icons, WheelMark } from "./ShowMarks";
import { placements, type Banner } from "../shared/banner.ts";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { styles, type Theme } from "../shared/pagePresets.ts";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  ArrowRight,
  ChartNoAxesColumn,
  Check,
  ChevronDown,
  Copy,
  Download,
  Eye,
  FileJson,
  ImagePlus,
  Maximize2,
  Monitor,
  PenLine,
  Plus,
  Redo2,
  RotateCcw,
  Smartphone,
  Trash2,
  Undo2,
  Upload,
  X,
} from "lucide-react";
import {
  PageSchema,
  defaultPage,
  kinds,
  names,
  type Channel,
  type Kind,
  type Page,
} from "../shared/channel.ts";
import { routeChallenge } from "../shared/challenge.ts";
import { extras } from "../shared/extras.ts";
import { requiredMs } from "../shared/playback.ts";
import type { Mask, Scenario } from "../shared/scenario.ts";
import { masks, neutralFace } from "../shared/masks.ts";
import { api } from "./document";
import { reportTitle, type StatsSettings } from "../shared/platformStats.ts";
import { LayerImage } from "./LayerImage";
import { AlertSettings } from "./AlertSettings";
import { AlertControls, AlertCanvas } from "./AlertDesigner";
import { AlertArtwork } from "./AlertArtwork";
import { alertSettings } from "../shared/alerts.ts";
import { MaskArt } from "./MaskArt";
import { DonationPreview } from "./Donate";
import "./page-design.css";

type Props = {
  channel: Channel;
  onSave: (c: Channel) => void;
  mask?: Mask;
  scenario?: Scenario;
  selectedStage?: string;
  draft?: Page;
};
type Change = (patch: Partial<Page>, group?: string) => void;
type Offer = Page["offers"][number];
type PaymentStatus = boolean | "loading" | "error";
type Asset = "avatar" | "cover";
type PaletteKey = "background" | "surface" | "ink" | "accent";

const panels = ["Profile", "Style", "Requests", "Alerts", "Files"] as const;
type Panel = (typeof panels)[number];
const labels = {
  name: ["Display name", 32],
  headline: ["Headline", 72],
  bio: ["About you", 240],
  rules: ["House rules", 200],
  placeholder: ["Message hint", 100],
  button: ["Send button", 32],
  thanks: ["After submission", 150],
} as const;
type Field = keyof typeof labels;
const fonts: Record<Page["font"], [string, string]> = {
  archivo: ["Archivo", "var(--font)"],
  round: ["Fredoka", "'Fredoka Variable',sans-serif"],
  condensed: ["Barlow Condensed", "'Barlow Condensed',sans-serif"],
  serif: ["Georgia", "Georgia,serif"],
  mono: ["Atkinson Mono", "'Atkinson Hyperlegible Mono Variable',monospace"],
};
const palettes: Record<PaletteKey, string> = {
  background: "Background",
  surface: "Form",
  ink: "Text",
  accent: "Accent",
};

function luminance(hex: string) {
  const linear = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}

function contrast(page: Page) {
  const a = luminance(page.ink),
    b = luminance(page.surface);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function explain(error: z.ZodError) {
  const first = error.issues[0];
  const field = String(first.path[0] ?? "");
  if (Object.hasOwn(labels, field))
    return `${labels[field as Field][0]} · ${first.message}`;
  if (field === "offers")
    return `Request ${Number(first.path[1]) + 1} · ${first.message}`;
  if (field === "customMasks") return `Face masks · ${first.message}`;
  return first.message;
}

// Keep unfinished text inputs editable across navigation, including an empty
// required field. The canonical schema still guards import, export and save.
const editSchema = z.strictObject({
  ...PageSchema.shape,
  ...Object.fromEntries(
    Object.entries(labels).map(([field, [, max]]) => [
      field,
      z.string().max(max),
    ]),
  ),
  offers: z
    .array(
      PageSchema.shape.offers.element.extend({ label: z.string().max(24) }),
    )
    .length(kinds.length),
  customMasks: z
    .array(
      PageSchema.shape.customMasks.element.extend({ name: z.string().max(28) }),
    )
    .max(8),
});
const savedEdit = z.object({ revision: z.int(), page: editSchema });
function storageKey(handle: string) {
  return `fanfold-page-1/${handle}`;
}
type History = {
  past: Page[];
  now: Page;
  next: Page[];
  time?: number;
  group?: string;
};
function initial({ channel, draft }: Props) {
  let page = PageSchema.parse(channel.page),
    revision = channel.revision,
    local = false;
  try {
    const restored = savedEdit.safeParse(
      JSON.parse(localStorage.getItem(storageKey(channel.handle)) ?? "null"),
    );
    if (
      restored.success &&
      new Set(restored.data.page.offers.map((o) => o.kind)).size ===
        kinds.length
    ) {
      page = restored.data.page;
      revision = restored.data.revision;
      local = true;
    }
  } catch {
    /* No usable local copy. */
  }
  const edits: History = draft
    ? { past: [page], now: draft, next: [] }
    : { past: [], now: page, next: [] };
  return {
    edits,
    revision: draft ? channel.revision : revision,
    note: draft
      ? "MCP draft opened. Review it before saving."
      : local
        ? "Local draft restored."
        : "",
  };
}

function Profile({
  page,
  edit,
  upload,
}: {
  page: Page;
  edit: Change;
  upload: (asset: Asset) => void;
}) {
  function field(name: Field, rows = 1) {
    const [title, max] = labels[name];
    const input = {
      id: `pd-field-${name}`,
      value: page[name],
      maxLength: max,
      onChange: (
        event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
      ) => edit({ [name]: event.target.value.replace(/[\r\n]+/g, " ") }, name),
    };
    return (
      <label className="pd-label" htmlFor={input.id}>
        <span>
          {title}
          <small>
            {page[name].length} / {max}
          </small>
        </span>
        {rows === 1 ? (
          <input {...input} />
        ) : (
          <textarea {...input} rows={rows} />
        )}
      </label>
    );
  }
  return (
    <>
      <div className="pd-pictures">
        {(["avatar", "cover"] as const).map((asset) => {
          const name = asset === "avatar" ? "Avatar" : "Cover";
          return (
            <div key={asset} className="pd-picture">
              <button
                type="button"
                aria-label={
                  (page[asset] ? "Replace " : "Add ") + name.toLowerCase()
                }
                onClick={() => upload(asset)}
              >
                {page[asset] ? (
                  <img src={`/api/media/${page[asset]}`} alt="" />
                ) : (
                  <ImagePlus size={19} />
                )}
                <span>{name}</span>
              </button>
              {page[asset] && (
                <button
                  type="button"
                  className="pd-remove"
                  onClick={() => edit({ [asset]: undefined })}
                  aria-label={`Remove ${name}`}
                >
                  <X size={15} />
                </button>
              )}
            </div>
          );
        })}
      </div>
      {field("name")}
      {field("headline", 2)}
      {field("bio", 3)}
      <h3>Request form</h3>
      {field("placeholder", 2)}
      {field("button")}
      {field("rules", 3)}
      {field("thanks", 2)}
    </>
  );
}

function ColorInput({
  name,
  value,
  apply,
}: {
  name: string;
  value: string;
  apply: (hex: string) => void;
}) {
  const [typing, write] = useState<string>();
  return (
    <div className="pd-color">
      <span>{name}</span>
      <div>
        <input
          type="color"
          aria-label={`${name} color`}
          value={value}
          onChange={(e) => {
            write(undefined);
            apply(e.target.value);
          }}
        />
        <input
          aria-label={`${name} hex`}
          spellCheck={false}
          autoComplete="off"
          maxLength={7}
          value={typing ?? value.toUpperCase()}
          onChange={(e) => {
            const next = e.target.value;
            write(next);
            if (/^#?[0-9a-f]{6}$/i.test(next))
              apply(`#${next.replace("#", "")}`);
          }}
          onBlur={() => write(undefined)}
        />
      </div>
    </div>
  );
}

function Style({ page, edit }: { page: Page; edit: Change }) {
  const ratio = contrast(page);
  return (
    <>
      <div className="pd-templates">
        {Object.entries(styles).map(([name, theme]) => {
          const match = Object.entries(theme).every(
            ([key, value]) => page[key as keyof Theme] === value,
          );
          return (
            <button
              type="button"
              key={name}
              onClick={() => edit(theme)}
              aria-pressed={match}
            >
              <span
                style={{
                  background: theme.background,
                  color: theme.ink,
                  fontFamily: fonts[theme.font][1],
                }}
              >
                <b
                  style={{
                    background: theme.surface,
                    borderRadius: theme.radius * 0.55,
                  }}
                >
                  Aa
                  <i style={{ background: theme.accent }} />
                </b>
              </span>
              {name}
              {match && <Check size={14} />}
            </button>
          );
        })}
      </div>
      <h3>Layout</h3>
      <div className="pd-layout">
        {(["split", "stack", "poster"] as const).map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={page.layout === option}
            onClick={() => edit({ layout: option })}
          >
            <span className={`pd-wire pd-${option}`}>
              <i />
              <i />
            </span>
            {option}
          </button>
        ))}
      </div>
      <div className="pd-pair">
        <label className="pd-label">
          Typeface
          <select
            style={{ fontFamily: fonts[page.font][1] }}
            value={page.font}
            onChange={(e) => edit({ font: e.target.value as Page["font"] })}
          >
            {Object.entries(fonts).map(([key, [name, font]]) => (
              <option key={key} style={{ fontFamily: font }} value={key}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="pd-label">
          Pattern
          <select
            value={page.pattern}
            onChange={(e) =>
              edit({ pattern: e.target.value as Page["pattern"] })
            }
          >
            {["none", "waves", "dots", "lines"].map((val) => (
              <option key={val} value={val}>
                {val[0].toUpperCase() + val.slice(1)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="pd-label">
        <span>
          Corner radius<small>{page.radius} px</small>
        </span>
        <input
          type="range"
          min={0}
          max={38}
          step={1}
          value={page.radius}
          onChange={(e) => edit({ radius: Number(e.target.value) }, "radius")}
        />
      </label>
      <h3>Colors</h3>
      <div className="pd-pair">
        {(Object.keys(palettes) as PaletteKey[]).map((key) => (
          <ColorInput
            key={key}
            name={palettes[key]}
            value={page[key]}
            apply={(value) => edit({ [key]: value }, key)}
          />
        ))}
      </div>
      {ratio < 4.5 && (
        <div className="pd-warning">
          Text contrast is low ({ratio.toFixed(1)} to 1).{" "}
          <button
            type="button"
            className="pd-link"
            onClick={() =>
              edit({
                ink: luminance(page.surface) > 0.179 ? "#000000" : "#ffffff",
              })
            }
          >
            Improve readability
          </button>
        </div>
      )}
    </>
  );
}

function NumberInput({
  value,
  min,
  max,
  label,
  apply,
}: {
  value: number;
  min: number;
  max: number;
  label: string;
  apply: (val: number) => void;
}) {
  const [draft, setDraft] = useState<string>();
  return (
    <label className="pd-label">
      {label}
      <input
        inputMode="numeric"
        min={min}
        max={max}
        type="number"
        step={1}
        value={draft ?? value}
        onChange={(e) => {
          const raw = e.target.value,
            n = Number(raw);
          setDraft(raw);
          if (raw !== "" && Number.isInteger(n) && n >= min && n <= max)
            apply(n);
        }}
        onBlur={() => {
          if (draft) setDraftAndApply();
          setDraft(undefined);
        }}
      />
    </label>
  );
  function setDraftAndApply() {
    const next = Math.max(min, Math.min(max, Math.round(Number(draft))));
    if (Number.isFinite(next) && next !== value) apply(next);
  }
}

function MaskGlyph({ mask }: { mask: Mask }) {
  return (
    <span className="pd-mask" aria-hidden>
      <svg viewBox="0 0 100 100" aria-hidden>
        <ellipse cx={50} cy={55} rx={29} ry={34} fill="#ddd7ff" />
        <path
          d="M37 49v3m26-3v3m-17 19q4 4 8 0"
          fill="none"
          stroke="#1b1924"
          strokeWidth="3.5"
          strokeLinecap="round"
        />
      </svg>
      <MaskArt mask={mask} points={neutralFace} width={240} height={240} />
    </span>
  );
}

function MaskOptions({
  page,
  edit,
  mask,
}: {
  page: Page;
  edit: Change;
  mask?: Mask;
}) {
  const list = page.customMasks;
  function add() {
    if (!mask || list.length >= 8) return;
    const used = new Set([...masks, ...list].map((m) => m.name.toLowerCase()));
    let k = 1;
    while (used.has(`stage mask ${k}`)) k++;
    edit({ customMasks: [...list, { name: `Stage mask ${k}`, mask }] });
  }
  return (
    <div className="pd-fields">
      <h3>
        My masks <small>{list.length} / 8</small>
      </h3>
      <p>
        Viewers can pick any of the {masks.length} presets and the masks you add
        here.
      </p>
      {list.map((item, i) => (
        <div
          className="pd-line"
          // biome-ignore lint/suspicious/noArrayIndexKey: The editable name changes while typing, slots remain stable.
          key={i}
        >
          <MaskGlyph mask={item.mask} />
          <input
            value={item.name}
            aria-label={`Custom mask ${i + 1}`}
            maxLength={28}
            onChange={(e) =>
              edit(
                {
                  customMasks: list.map((m, n) =>
                    n === i ? { ...m, name: e.target.value } : m,
                  ),
                },
                `mask${i}`,
              )
            }
          />
          <button
            type="button"
            className="icon-btn"
            aria-label={`Remove ${item.name}`}
            onClick={() =>
              edit({ customMasks: list.filter((_, n) => n !== i) })
            }
          >
            <Trash2 size={16} />
          </button>
        </div>
      ))}
      {!!mask?.parts.length && list.length < 8 && (
        <button type="button" className="btn pd-capture" onClick={add}>
          <MaskGlyph mask={mask} />
          <Plus size={15} />
          Add selected stage mask
        </button>
      )}
      <p>
        To make a mask, open{" "}
        <a className="pd-link" href="#studio">
          Studio
        </a>
        , choose Face masks and apply it to a stage. Return here with that stage
        selected.
      </p>
    </div>
  );
}

const spinCycle = extras.find((show) => show.name === "Spin cycle");
const wheelLabel = "Spin the wheel";

function LinkChallenge({
  page,
  item,
  edit,
  scenario,
}: {
  page: Page;
  item: Offer;
  edit: Change;
  scenario?: Scenario;
}) {
  const linked = page.challenge;
  const same = JSON.stringify(linked ?? spinCycle) === JSON.stringify(scenario);
  const mask = linked?.stages.some((stage) => stage.mask?.parts.length);
  const draw = linked?.stages.some((stage) => stage.mode === "random");
  const video = linked?.stages.some((stage) => stage.video);
  function attach(show?: Scenario) {
    const patch: Partial<Page> = { challenge: show && structuredClone(show) };
    const addWheel =
      show && show === spinCycle && item.label === names.challenge;
    const removeWheel =
      linked &&
      linked.name === spinCycle?.name &&
      item.label === wheelLabel &&
      !show?.stages.some((stage) => stage.mode === "random");
    if (addWheel || removeWheel)
      patch.offers = page.offers.map((offer) =>
        offer.kind === "challenge"
          ? { ...offer, label: addWheel ? wheelLabel : names.challenge }
          : offer,
      );
    edit(patch);
  }
  let reason = "";
  if (scenario) {
    try {
      routeChallenge(scenario, item.amount, item.seconds);
    } catch (e) {
      reason =
        e instanceof z.ZodError ? e.issues[0].message : (e as Error).message;
    }
  }
  return (
    <section className="pd-attach">
      <strong>{linked ? linked.name : "Host decides"}</strong>
      <p>
        {linked
          ? `${linked.stages.length} scenes. A win shows the viewer’s message on the final card. A cancellation skips it.`
          : "Mark a challenge complete or pass on it. Choose a wheel below or attach your own show from Studio."}
      </p>
      {!linked && spinCycle && (
        <>
          <button
            type="button"
            className="btn"
            onClick={() => attach(spinCycle)}
          >
            <WheelMark size={17} /> Use Spin cycle
          </button>
          <p>
            {spinCycle.description} Change the minimum above or enter 0 for free
            spins.
            {item.label === names.challenge &&
              ` Viewers will see “${wheelLabel}”.`}
          </p>
        </>
      )}
      {linked && item.amount > 0 && (
        <p>
          Keep the final card visible for at least{" "}
          {requiredMs(item.seconds) / 1000}s.
          {mask &&
            " Keep the mask on a visible face in Mask camera for 75% of each mask scene you reach."}
          {draw &&
            " Show each draw in Host or the overlay for 75% of its scene. Viewers pay for the show. There are no bets or cash prizes."}
          {(mask || draw) && " Leaving a scene early can release the hold."}
          {video &&
            " YouTube playback stays free and doesn’t count toward payment."}
        </p>
      )}
      {scenario && !same && (
        <>
          <button
            type="button"
            className="btn"
            disabled={!!reason}
            onClick={() => attach(scenario)}
          >
            {linked ? "Replace with" : "Attach"} “{scenario.name}”
          </button>
          {reason && <p role="status">{reason}</p>}
        </>
      )}
      {linked && (
        <button className="btn" type="button" onClick={() => attach()}>
          Use host decision instead
        </button>
      )}
      <p>
        <a href="#studio">Open Studio</a> to edit a show. Saving the page
        publishes a copy including media links. Later edits stay in Studio until
        you replace the copy.
      </p>
    </section>
  );
}

const allPositions = Object.keys(placements) as Banner["placement"][];

function SponsorSlots({
  page,
  edit,
  handle,
}: {
  page: Page;
  edit: Change;
  handle: string;
}) {
  const active = page.bannerSlots ?? allPositions;
  const path = "#p/" + handle + "/sponsor";
  const [copied, mark] = useState(false);
  const [manual, show] = useState("");
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => mark(false), 2400);
    return () => window.clearTimeout(t);
  }, [copied]);
  async function copy() {
    const url = new URL(path, location.href);
    try {
      await navigator.clipboard.writeText(url.href);
      show("");
      mark(true);
    } catch {
      show(url.href);
    }
  }
  return (
    <section className="pd-attach">
      <strong>Banner positions</strong>
      <p>
        Keep your face, game controls and captions clear. Sponsors can choose
        any position you allow here.
      </p>
      <div className="pd-slots">
        {allPositions.map((id) => (
          <label key={id}>
            <input
              type="checkbox"
              checked={active.includes(id)}
              onChange={(e) => {
                const slots = e.target.checked
                  ? [...active, id]
                  : active.filter((s) => s !== id);
                edit({ bannerSlots: slots.length === 4 ? undefined : slots });
              }}
            />
            {placements[id].label}
          </label>
        ))}
      </div>
      {!active.length && (
        <p role="status">Text ads only. Sponsors cannot attach an image.</p>
      )}
      <div className="pd-line">
        <button className="btn" type="button" onClick={copy}>
          {copied ? <Check size={15} /> : <Copy size={15} />}
          {copied ? "Copied" : "Copy sponsor link"}
        </button>
        <a href={path} target="_blank" rel="noopener">
          View saved page ↗
        </a>
      </div>
      {!!manual && (
        <input
          aria-label="Sponsor link"
          value={manual}
          readOnly
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
      {typeof location !== "undefined" &&
        ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname) && (
          <p>This link works on this computer only.</p>
        )}
    </section>
  );
}

function Requests({
  designAlert,
  handle,
  page,
  payments,
  edit,
  mask,
  scenario,
  selectedStage,
}: {
  designAlert: () => void;
  handle: string;
  page: Page;
  payments: PaymentStatus;
  edit: Change;
  mask?: Mask;
  scenario?: Scenario;
  selectedStage?: string;
}) {
  const [open, expand] = useState<Kind>();
  const items = page.offers;
  function update(item: Offer, patch: Partial<Offer>, key?: string) {
    edit(
      {
        offers: items.map((o) =>
          o.kind === item.kind ? { ...o, ...patch } : o,
        ),
      },
      key && item.kind + key,
    );
  }
  function move(i: number, delta: number) {
    const next = [...items];
    next.splice(i + delta, 0, ...next.splice(i, 1));
    edit({ offers: next });
  }
  return (
    <>
      <div className="pd-line">
        <b>{page.paused ? "Requests paused" : "Accepting requests"}</b>
        <button
          type="button"
          className="pd-switch"
          role="switch"
          aria-label="Accept requests"
          aria-checked={!page.paused}
          onClick={() => edit({ paused: !page.paused })}
        >
          <i />
        </button>
      </div>
      <p>
        {payments !== false && "Set the price to 0 for free requests. "}
        Review submissions and adjust moderation in{" "}
        <a href="#inbox" className="pd-link" target="_blank" rel="noopener">
          Inbox <ArrowUpRight size={13} aria-hidden />
        </a>
        .
      </p>
      {payments === false && (
        <p className="pd-warning" role="status">
          Test payments are unavailable here. Set a price of 0 to let viewers
          send a request on this server.
        </p>
      )}
      {payments === "error" && (
        <p className="pd-warning" role="status">
          Couldn’t check whether this server accepts test payments. Your prices
          are unchanged.
        </p>
      )}
      <div className="pd-requests">
        {items.map((item, i) => {
          const { kind, amount, enabled, seconds, label } = item;
          const Icon = icons[kind],
            name = names[kind];
          return (
            <div key={kind} className="pd-request" data-open={open === kind}>
              <div className="pd-line">
                <button
                  className="pd-request-name"
                  type="button"
                  aria-expanded={open === kind}
                  onClick={() => expand(open === kind ? undefined : kind)}
                >
                  <Icon size={17} />
                  <span>
                    <b>{label || name}</b>
                    <small>
                      {enabled
                        ? (amount ? `${amount} test CKB` : "Free") +
                          " · " +
                          seconds +
                          "s"
                        : "Hidden"}
                      {kind === "message" &&
                        enabled &&
                        (alertSettings(page).voice === "off"
                          ? " · Voice off"
                          : " · Voice on")}
                      {kind === "challenge" &&
                        !page.challenge &&
                        spinCycle &&
                        " · Add wheel"}
                    </small>
                  </span>
                  <ChevronDown size={16} />
                </button>
                <button
                  type="button"
                  className="pd-switch"
                  role="switch"
                  aria-checked={enabled}
                  aria-label={`Show ${name}`}
                  onClick={() => update(item, { enabled: !enabled })}
                >
                  <i />
                </button>
              </div>
              {open === kind && (
                <div className="pd-fields">
                  <div className="pd-line">
                    <b>{name}</b>
                    <button
                      className="icon-btn"
                      type="button"
                      disabled={!i}
                      aria-label={`Move ${name} up`}
                      onClick={() => move(i, -1)}
                    >
                      <ArrowUp size={16} />
                    </button>
                    <button
                      className="icon-btn"
                      type="button"
                      disabled={i === items.length - 1}
                      aria-label={`Move ${name} down`}
                      onClick={() => move(i, 1)}
                    >
                      <ArrowDown size={16} />
                    </button>
                  </div>
                  <label className="pd-label">
                    Viewer label
                    <input
                      maxLength={24}
                      value={label}
                      onChange={(e) =>
                        update(item, { label: e.target.value }, "label")
                      }
                    />
                  </label>
                  <div className="pd-pair">
                    <NumberInput
                      label={
                        kind === "sponsor"
                          ? "Spot (test CKB)"
                          : kind === "video"
                            ? "Min. tip (test CKB)"
                            : "Min. test CKB"
                      }
                      min={0}
                      max={100}
                      value={amount}
                      apply={(n) => update(item, { amount: n }, "price")}
                    />
                    <NumberInput
                      label={
                        kind === "challenge" && page.challenge
                          ? "Final card (s)"
                          : kind === "video"
                            ? "Alert length (s)"
                            : "Seconds"
                      }
                      min={5}
                      max={90}
                      value={seconds}
                      apply={(n) => update(item, { seconds: n }, "seconds")}
                    />
                  </div>
                  {kind === "video" && (
                    <p>
                      {amount > 0
                        ? `Viewers can attach a YouTube link to a tip. Show the tip alert for at least ${requiredMs(seconds) / 1000}s to receive it. You decide whether to play the video.`
                        : "Viewers can suggest a video for free. Set a minimum tip to accept video requests with donations."}
                    </p>
                  )}
                  {kind === "mask" && amount > 0 && (
                    <p>
                      Start Mask camera in Host. Keep the mask on a visible face
                      and the request card on screen for at least{" "}
                      {requiredMs(seconds) / 1000}s each. Missing either
                      releases the hold.
                    </p>
                  )}
                  {kind === "message" && (
                    <button className="btn" type="button" onClick={designAlert}>
                      Design message alert
                      <ArrowUpRight size={15} />
                    </button>
                  )}
                  {kind === "message" && (
                    <AlertSettings
                      page={page}
                      item={item}
                      edit={edit}
                      setSeconds={(n) => update(item, { seconds: n })}
                    />
                  )}
                  {kind === "message" && (
                    <AlertArtwork
                      page={page}
                      item={item}
                      stages={scenario?.stages}
                      selectedStage={selectedStage}
                      edit={edit}
                      setSeconds={(n) => update(item, { seconds: n })}
                    />
                  )}
                  {kind === "sponsor" && (
                    <SponsorSlots page={page} handle={handle} edit={edit} />
                  )}
                  {kind === "challenge" && (
                    <LinkChallenge
                      page={page}
                      item={item}
                      edit={edit}
                      scenario={scenario}
                    />
                  )}
                  {kind === "mask" && (
                    <MaskOptions page={page} edit={edit} mask={mask} />
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {!items.some((o) => o.enabled) && (
        <p className="pd-warning">
          Requests are paused. Enable at least one type to accept them.
        </p>
      )}
    </>
  );
}

function Files({
  page,
  payments,
  handle,
  restore,
  reset,
  dirty,
}: {
  page: Page;
  payments: PaymentStatus;
  handle: string;
  restore: (page: Page) => void;
  reset: () => void;
  dirty: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [error, warn] = useState("");
  const [text, write] = useState("");
  function restoreDefaults() {
    const defaults = defaultPage(page.name.trim() || handle);
    for (const offer of defaults.offers) {
      if (payments === false) offer.amount = 0;
      else if (payments !== true)
        offer.amount =
          page.offers.find((o) => o.kind === offer.kind)?.amount ??
          offer.amount;
    }
    restore(defaults);
  }
  function load(raw: string) {
    warn("");
    try {
      const value = JSON.parse(raw);
      const next = PageSchema.safeParse(value?.page ?? value);
      if (!next.success) {
        warn(explain(next.error));
        return;
      }
      restore(next.data);
      write("");
    } catch {
      warn("Choose a valid Fanfold page JSON file.");
    }
  }
  function download() {
    const data = PageSchema.safeParse(page);
    if (!data.success) {
      warn(explain(data.error));
      return;
    }
    const file = new Blob([JSON.stringify(data.data, null, 2)], {
      type: "application/json",
    });
    const href = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = href;
    link.download = `${handle}-page.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(href), 1000);
  }
  return (
    <>
      <h3>
        <FileJson size={17} />
        Page settings
      </h3>
      <p>
        Save a copy of this design or open settings from MCP. The file includes
        request types and custom masks. Images stay in this studio and are
        referenced by ID.
      </p>
      <div className="pd-pair">
        <button className="btn" type="button" onClick={download}>
          <Download size={15} />
          Export JSON
        </button>
        <button
          className="btn"
          type="button"
          onClick={() => ref.current?.click()}
        >
          <Upload size={15} />
          Import JSON
        </button>
        <input
          type="file"
          accept=".json,application/json"
          hidden
          ref={ref}
          onChange={async (event) => {
            const f = event.target.files?.[0];
            event.target.value = "";
            if (!f) return;
            if (f.size > 128 * 1024) return warn("Choose a file under 128 KB.");
            try {
              load(await f.text());
            } catch {
              warn("Could not read the file.");
            }
          }}
        />
      </div>
      <label className="pd-label">
        Paste page JSON
        <textarea
          className="pd-json"
          rows={6}
          maxLength={131072}
          spellCheck={false}
          value={text}
          placeholder='{ "name": … }'
          onChange={(e) => write(e.target.value)}
        />
      </label>
      <button
        type="button"
        className="btn"
        disabled={!text.trim()}
        onClick={() => load(text)}
      >
        Open in editor
      </button>
      {error && (
        <p role="alert" className="pd-warning">
          {error}
        </p>
      )}
      <h3>Start over</h3>
      <button className="btn" type="button" disabled={!dirty} onClick={reset}>
        <RotateCcw size={15} />
        Restore saved page
      </button>
      <button className="btn" type="button" onClick={restoreDefaults}>
        Use default design and settings
      </button>
      {typeof payments !== "boolean" && (
        <p role="status">
          Current prices stay in place until we can check payment availability.
        </p>
      )}
      <p>Changes stay in your local draft until you save the page.</p>
    </>
  );
}

function PageDesignEditor(props: Props) {
  const { channel, onSave, mask } = props;
  const [{ edits, note, revision }] = useState(() => initial(props));
  const [stack, setStack] = useState(edits);
  const [base, setBase] = useState(revision);
  const [panel, setPanel] = useState<Panel>("Profile");
  const [upload, showUpload] = useState<Asset>();
  const [focus, setFocus] = useState(false);
  const [phone, setPhone] = useState(false);
  const [busy, working] = useState(false);
  const [feedback, tell] = useState(note);
  const [fault, warn] = useState("");
  const [persistent, storage] = useState(true);
  const [copied, mark] = useState(false);
  const [manual, showManual] = useState(false);
  const page = stack.now;
  const [payments, setPayments] = useState<PaymentStatus>("loading");
  const [imports, setImports] = useState<StatsSettings["configured"]>();
  useEffect(() => {
    let active = true;
    void api<{ payments: boolean; imports?: StatsSettings["configured"] }>(
      "config",
    ).then(
      (config) => {
        if (active) {
          setImports(config?.imports);
          setPayments(
            typeof config?.payments === "boolean" ? config.payments : "error",
          );
        }
      },
      () => {
        if (active) setPayments("error");
      },
    );
    return () => {
      active = false;
    };
  }, []);
  const message = page.offers.find((item) => item.kind === "message")!;
  function changeDuration(seconds: number) {
    edit(
      {
        offers: page.offers.map((item) =>
          item.kind === "message" ? { ...item, seconds } : item,
        ),
      },
      "messageseconds",
    );
  }
  const live = PageSchema.parse(channel.page);
  const dirty = JSON.stringify(page) !== JSON.stringify(live);
  const key = storageKey(channel.handle);
  const stale = base !== channel.revision && dirty;
  const url = new URL(
    `#p/${channel.handle}`,
    typeof window === "undefined"
      ? "http://127.0.0.1:4320/"
      : window.location.href,
  ).href;

  useEffect(() => {
    try {
      if (dirty)
        localStorage.setItem(key, JSON.stringify({ page, revision: base }));
      else localStorage.removeItem(key);
      storage(true);
    } catch {
      storage(false);
    }
  }, [key, page, dirty, base]);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => mark(false), 2400);
    return () => clearTimeout(timer);
  }, [copied]);

  function replace(next: Page, group?: string) {
    const now = Date.now();
    const combine =
      group && group === stack.group && now - (stack.time ?? 0) < 650;
    setStack({
      past: combine ? stack.past : [...stack.past.slice(-49), page],
      now: next,
      next: [],
      group,
      time: now,
    });
    tell("");
    warn("");
  }
  function edit(patch: Partial<Page>, group?: string) {
    replace({ ...page, ...patch }, group);
  }
  function travel(undo: boolean) {
    const { past, next } = stack;
    if (undo && past.length)
      setStack({
        past: past.slice(0, -1),
        now: past[past.length - 1],
        next: [page, ...next],
      });
    if (!undo && next.length)
      setStack({ past: [...past, page], now: next[0], next: next.slice(1) });
    tell("");
    warn("");
  }
  function reset() {
    replace(live);
    setBase(channel.revision);
  }
  async function save() {
    if (busy || stale || !dirty) return;
    const result = PageSchema.safeParse(page);
    if (!result.success) {
      const field = result.error.issues[0]?.path[0];
      setPanel(
        field === "alerts" && result.error.issues[0]?.path[1] === "design"
          ? "Alerts"
          : field === "offers" ||
              field === "customMasks" ||
              field === "challenge" ||
              field === "bannerSlots" ||
              field === "alerts" ||
              field === "messageArt" ||
              !field
            ? "Requests"
            : "Profile",
      );
      setFocus(false);
      return warn(explain(result.error));
    }
    working(true);
    warn("");
    try {
      const updated = await api<Channel>("account/page", {
        handle: channel.handle,
        revision: channel.revision,
        page: result.data,
      });
      const clean = PageSchema.parse(updated.page);
      setStack({ ...stack, now: clean });
      setBase(updated.revision);
      onSave(updated);
      tell("Page saved.");
    } catch (e) {
      warn((e as Error).message);
    } finally {
      working(false);
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      mark(true);
      showManual(false);
    } catch {
      showManual(true);
    }
  }
  return (
    <main className="pd-editor" data-focus={focus}>
      <header className="pd-header">
        <div className="pd-title">
          <h1>Donation page</h1>
          <a
            href={`#p/${channel.handle}`}
            target="_blank"
            rel="noopener noreferrer"
            title="Open saved viewer page"
          >
            @{channel.handle}
            <ArrowUpRight size={14} />
          </a>
        </div>
        <div className="pd-history">
          <button
            type="button"
            disabled={busy || !stack.past.length}
            aria-label="Undo page edit"
            title="Undo"
            className="icon-btn"
            onClick={() => travel(true)}
          >
            <Undo2 size={17} />
          </button>
          <button
            type="button"
            disabled={busy || !stack.next.length}
            aria-label="Redo page edit"
            title="Redo"
            className="icon-btn"
            onClick={() => travel(false)}
          >
            <Redo2 size={17} />
          </button>
        </div>
        <div className="pd-actions">
          <button
            type="button"
            className="btn pd-expand"
            aria-pressed={focus}
            onClick={() => setFocus(!focus)}
          >
            {focus ? (
              <>
                <PenLine size={15} />
                Edit
              </>
            ) : (
              <>
                <Eye size={16} />
                Preview
              </>
            )}
          </button>
          <button
            type="button"
            className="btn"
            onClick={copy}
            title="Copy saved viewer page link"
          >
            {copied ? (
              <>
                <Check size={15} />
                Copied
              </>
            ) : (
              <>
                <Copy size={15} />
                Copy link
              </>
            )}
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={!dirty || busy || stale}
            onClick={save}
          >
            {busy ? "Saving…" : dirty ? "Save page" : "Saved"}
          </button>
        </div>
      </header>
      {manual && (
        <label className="pd-banner">
          Copy this link
          <input readOnly value={url} onFocus={(e) => e.target.select()} />
          <button
            type="button"
            aria-label="Dismiss link"
            onClick={() => showManual(false)}
          >
            <X size={15} />
          </button>
        </label>
      )}
      {stale ? (
        <div className="pd-banner" role="alert">
          Your draft started from an older page.
          <button
            type="button"
            className="pd-link"
            onClick={() => setBase(channel.revision)}
          >
            Keep my draft
          </button>
          <button type="button" className="pd-link" onClick={reset}>
            Load current page
          </button>
        </div>
      ) : fault || feedback ? (
        <div
          className="pd-banner"
          data-error={!!fault}
          role={fault ? "alert" : "status"}
        >
          {fault || feedback}
          <button
            type="button"
            aria-label="Dismiss message"
            onClick={() => {
              warn("");
              tell("");
            }}
          >
            <X size={15} />
          </button>
        </div>
      ) : null}
      <div className="pd-work" data-alerts={panel === "Alerts"}>
        <aside className="pd-inspector">
          <div className="pd-nav">
            {panels.map((name) => (
              <button
                type="button"
                key={name}
                onClick={() => setPanel(name)}
                aria-pressed={panel === name}
              >
                {name}
              </button>
            ))}
          </div>
          <div className="pd-scroll" key={panel}>
            <fieldset className="pd-form" disabled={busy}>
              {panel === "Profile" && (
                <>
                  {!props.draft &&
                    imports &&
                    Object.values(imports).some(Boolean) && (
                      <a
                        className="pd-reports"
                        href="#partners/list/stats"
                        target={dirty ? "_blank" : undefined}
                        rel="noopener"
                      >
                        <ChartNoAxesColumn size={22} aria-hidden />
                        <span>
                          <strong>{reportTitle(imports)}</strong>
                          Import or view your private report
                        </span>
                        {dirty ? (
                          <ArrowUpRight size={17} aria-hidden />
                        ) : (
                          <ArrowRight size={17} aria-hidden />
                        )}
                      </a>
                    )}
                  <Profile page={page} edit={edit} upload={showUpload} />
                </>
              )}
              {panel === "Style" && <Style page={page} edit={edit} />}
              {panel === "Requests" && (
                <Requests
                  payments={payments}
                  designAlert={() => setPanel("Alerts")}
                  handle={channel.handle}
                  scenario={props.scenario}
                  selectedStage={props.selectedStage}
                  page={page}
                  edit={edit}
                  mask={mask}
                />
              )}
              {panel === "Alerts" && (
                <AlertControls
                  page={page}
                  item={message}
                  edit={edit}
                  fonts={fonts}
                  ColorInput={ColorInput}
                  sound={
                    <AlertSettings
                      page={page}
                      item={message}
                      edit={edit}
                      setSeconds={changeDuration}
                    />
                  }
                  artwork={
                    <AlertArtwork
                      page={page}
                      item={message}
                      stages={props.scenario?.stages}
                      selectedStage={props.selectedStage}
                      edit={edit}
                      setSeconds={changeDuration}
                    />
                  }
                />
              )}
              {panel === "Files" && (
                <Files
                  payments={payments}
                  page={page}
                  handle={channel.handle}
                  restore={(next) => {
                    replace(next);
                    setPanel("Profile");
                    tell("Design loaded. Review it before saving.");
                  }}
                  reset={reset}
                  dirty={dirty}
                />
              )}
            </fieldset>
          </div>
          <div className="pd-state">
            {dirty
              ? persistent
                ? "Draft on this device"
                : "Storage unavailable. Save to keep changes."
              : "Up to date"}
            <a href="#inbox">
              Inbox <ArrowUpRight size={14} />
            </a>
          </div>
        </aside>
        {panel === "Alerts" ? (
          <AlertCanvas
            page={page}
            item={message}
            edit={edit}
            focus={focus}
            toggle={() => setFocus(!focus)}
            busy={busy}
          />
        ) : (
          <section className="pd-preview" aria-label="Donation page preview">
            <div className="pd-top">
              <span>Interactive preview</span>
              <div>
                <button
                  type="button"
                  aria-label="Fit to window"
                  aria-pressed={!phone}
                  title="Fit to window"
                  onClick={() => setPhone(false)}
                >
                  <Monitor size={16} />
                </button>
                <button
                  type="button"
                  aria-label="Phone size"
                  aria-pressed={phone}
                  title="Phone size"
                  onClick={() => setPhone(true)}
                >
                  <Smartphone size={16} />
                </button>
              </div>
              <button
                type="button"
                title={focus ? "Show editor" : "Expand preview"}
                aria-label={focus ? "Show editor" : "Expand preview"}
                onClick={() => setFocus(!focus)}
              >
                {focus ? <X size={16} /> : <Maximize2 size={16} />}
              </button>
            </div>
            <div className="pd-viewport" data-phone={phone}>
              <div className="pd-page">
                <DonationPreview
                  page={page}
                  channel={channel}
                  unsaved={dirty}
                />
              </div>
            </div>
          </section>
        )}
      </div>
      {upload && (
        <LayerImage
          replace={!!page[upload]}
          apply={(id) => {
            edit({ [upload]: id });
            showUpload(undefined);
          }}
          close={() => showUpload(undefined)}
        />
      )}
    </main>
  );
}

export function PageDesign(props: Props) {
  return <PageDesignEditor key={props.channel.handle} {...props} />;
}
