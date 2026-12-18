import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { createElement as element } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { z } from "zod";
import { sql } from "./db.ts";
import {
  packTiming,
  PackInputSchema,
  publicationIssue,
  type Pack,
  type PackInput,
  type PackTiming,
  type Sales,
} from "../shared/catalog.ts";
import { examples } from "../shared/examples.ts";
import { platePath } from "../shared/alertDesign.ts";
import type { Layer } from "../shared/scenario.ts";
import { current } from "./accounts.ts";
import { decide, receipts, reserve } from "./pay.ts";

const purchase = z.strictObject({
  retryHash: z
    .string()
    .regex(/^0x[a-f0-9]{64}$/)
    .optional(),
});
const visibility = z.strictObject({ listed: z.boolean() });

function fail(statusCode: number, message: string): never {
  throw Object.assign(new Error(message), { statusCode });
}
async function studio(req: FastifyRequest) {
  const channel = await current(req);
  if (channel) return `account:${channel.handle}`;
  // Legacy guest studios have UUID keys. Registered principals live in a
  // separate namespace and can only be obtained from the server session.
  const key = z.uuid().safeParse(req.headers["x-studio-id"]);
  if (!key.success) fail(400, "Sign in again or reopen the guest studio.");
  return key.data.toLowerCase();
}
function packId(req: FastifyRequest) {
  const params = z.object({ id: z.uuid() }).safeParse(req.params);
  if (!params.success) fail(400, "Choose a valid component.");
  return params.data.id;
}

function starterPacks(): PackInput[] {
  // Free components are also in the demo scenarios. The paid devnet
  // editions use their own labels, palette and choreography.
  const byId = (id: string) => {
    const stage = examples.flatMap((s) => s.stages).find((s) => s.id === id);
    if (!stage) throw Error(`Missing component prototype: ${id}`);
    return stage.layers;
  };
  function edition(
    id: string,
    colors: Record<string, string>,
    labels: Record<string, string>,
  ) {
    return byId(id).map((layer, i): Layer => ({
      ...layer,
      color: colors[layer.color] ?? layer.color,
      ...(layer.text ? { text: labels[layer.text] ?? layer.text } : {}),
      ...(layer.kind === "text"
        ? { motion: "slide", delay: 0.3 }
        : layer.kind === "star"
          ? { motion: "pulse", delay: 0.5 }
          : { delay: i * 0.025 }),
    }));
  }
  const author = "Fanfold Studio";
  return [
    {
      author,
      name: "Heart meter",
      description: "Fill a red heart with audience taps.",
      price: 0,
      layers: byId("cheer"),
    },
    {
      author,
      name: "Neon countdown",
      description: "An arcade timer with three lights and a sliding title.",
      price: 3,
      layers: edition(
        "loot",
        { "#FF4076": "#FFD642", "#60FFD7": "#C09AFF" },
        { "LAST LIFE": "NEXT UP" },
      ),
    },
    {
      author,
      name: "Live Q&A",
      description: "A question bubble with a row of audio levels.",
      price: 0,
      layers: byId("topic"),
    },
    {
      author,
      name: "Victory seal",
      description: "A spinning rosette with a two-line celebration.",
      price: 5,
      layers: edition(
        "trick",
        { "#F7FF36": "#69FFCF", "#360C48": "#002F49", "#9533DA": "#006B91" },
        { FREESTYLE: "FINAL ROUND", SUMMIT: "GREAT", RUSH: "JOB!" },
      ),
    },
    {
      author,
      name: "Sketch card",
      description: "A tilted drawing prompt framed by an orange burst.",
      price: 0,
      layers: byId("draw"),
    },
    {
      author,
      name: "Tea break",
      description: "A cup for the intermission with a pulsing star.",
      price: 2,
      layers: edition(
        "menu",
        { "#FFCD83": "#BDE787", "#402318": "#0B453B" },
        { NIGHT: "BREAK", "ROAST COFFEE": "BACK SOON" },
      ),
    },
  ].map((pack) => PackInputSchema.parse(pack));
}

async function setup() {
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(486256)`;
    await tx`CREATE TABLE IF NOT EXISTS ff_catalog (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      created_at timestamptz NOT NULL DEFAULT now(),
      creator text,
      name text NOT NULL,
      author text NOT NULL,
      description text NOT NULL,
      price integer NOT NULL CHECK (price BETWEEN 0 AND 100),
      layers jsonb NOT NULL CHECK (jsonb_array_length(layers) BETWEEN 1 AND 24)
    )`;
    await tx`ALTER TABLE ff_catalog ADD COLUMN IF NOT EXISTS listed boolean NOT NULL DEFAULT true`;
    await tx`CREATE TABLE IF NOT EXISTS ff_catalog_orders (
      pack_id uuid NOT NULL REFERENCES ff_catalog(id),
      buyer text NOT NULL,
      payment_key text PRIMARY KEY REFERENCES ff_payments(key),
      superseded boolean NOT NULL DEFAULT false
    )`;
    // Preserve all existing guest ownership, purchases and receipt keys.
    await tx`DO $migration$
      BEGIN
        IF EXISTS (SELECT FROM pg_attribute WHERE attrelid='ff_catalog'::regclass
            AND attname='creator' AND atttypid='uuid'::regtype) THEN
          ALTER TABLE ff_catalog ALTER COLUMN creator TYPE text USING creator::text;
        END IF;
        IF EXISTS (SELECT FROM pg_attribute WHERE attrelid='ff_catalog_orders'::regclass
            AND attname='buyer' AND atttypid='uuid'::regtype) THEN
          ALTER TABLE ff_catalog_orders ALTER COLUMN buyer TYPE text USING buyer::text;
        END IF;
      END
    $migration$`;
    await tx`CREATE UNIQUE INDEX IF NOT EXISTS ff_catalog_current
      ON ff_catalog_orders(buyer, pack_id) WHERE NOT superseded`;
    await tx`CREATE INDEX IF NOT EXISTS ff_catalog_sales
      ON ff_catalog_orders(pack_id) WHERE NOT superseded`;
    for (const [i, pack] of starterPacks().entries()) {
      const id = `bda94dea-5665-4eab-bc26-${String(i + 1).padStart(12, "0")}`;
      await tx`INSERT INTO ff_catalog(id,name,author,description,price,layers)
        VALUES (${id},${pack.name},${pack.author},${pack.description},${pack.price},${tx.json(pack.layers)})
        ON CONFLICT(id) DO NOTHING`;
    }
  });
}

// Keep the listing free of source data, private studio IDs and payment secrets.
// Ownership follows durable payment evidence, including across restarts.
async function list(buyer: string, id?: string): Promise<Pack[]> {
  type Listing = Omit<Pack, "sales" | keyof PackTiming> & {
    sales: Sales | null;
    cues: Parameters<typeof packTiming>[0];
  };
  const rows = await sql<
    Listing[]
  >`SELECT c.id,c.name,c.author,c.description,c.price,c.listed,
    jsonb_array_length(c.layers) AS "layerCount",
    (SELECT json_agg(json_build_object('delay',part->'delay','duration',part->'duration'))
      FROM jsonb_array_elements(c.layers) AS part) AS cues,
    (c.creator IS NOT DISTINCT FROM ${buyer}::text) AS mine,
    (c.price=0 OR c.creator IS NOT DISTINCT FROM ${buyer}::text OR
      coalesce(p.status='paid' AND p.invoice='Paid' AND p.payment='Success'
        AND p.amount=c.price,false)) AS owned,
    CASE WHEN p.key IS NOT NULL THEN json_build_object(
      'key',p.key,'hash',p.hash,'amount',p.amount,'status',p.status,
      'invoice',p.invoice,'payment',p.payment) END AS receipt,
    CASE WHEN c.creator=${buyer} AND c.price>0 THEN (
      SELECT json_build_object('count',count(*),'amount',coalesce(sum(s.amount),0))
      FROM ff_catalog_orders sale
      JOIN ff_payments s ON s.key=sale.payment_key
      WHERE sale.pack_id=c.id AND NOT sale.superseded
        AND s.status='paid' AND s.invoice='Paid' AND s.payment='Success'
        AND s.amount=c.price
    ) END AS sales
    FROM ff_catalog c
    LEFT JOIN ff_catalog_orders o ON o.pack_id=c.id AND o.buyer=${buyer} AND NOT o.superseded
    LEFT JOIN ff_payments p ON p.key=o.payment_key
    WHERE (c.listed OR c.creator=${buyer} OR o.payment_key IS NOT NULL)
    ${id ? sql`AND c.id=${id}` : sql``}
    ORDER BY c.created_at DESC,c.id`;
  // Only aggregated fit information leaves the server before purchase.
  return rows.map(({ sales, cues, ...pack }) => ({
    ...pack,
    ...packTiming(cues),
    ...(sales ? { sales } : {}),
  }));
}

async function detail(buyer: string, id: string) {
  const [pack] = await list(buyer, id);
  return pack ?? fail(404, "Component not found.");
}

async function buy(buyer: string, id: string, retryHash?: string) {
  await sql.begin(async (tx) => {
    // Serialize first orders, retries and unlisting on the same row. An order
    // committed before removal can finish, but no new invoice can follow it.
    const [pack] =
      await tx`SELECT price, creator, listed FROM ff_catalog WHERE id=${id} FOR UPDATE`;
    if (!pack) fail(404, "Component not found.");
    if (pack.creator === buyer) return;
    const [order] = await tx`SELECT payment_key FROM ff_catalog_orders
      WHERE buyer=${buyer} AND pack_id=${id} AND NOT superseded`;
    if (!pack.listed && !order)
      fail(404, "This component is no longer listed.");
    if (!pack.price) return;
    if (order) {
      // Only a new, explicitly confirmed attempt after terminal cancellation
      // may replace an order. Late retries carrying the previous hash are inert.
      if (!retryHash) return;
      const [previous] = await receipts(order.payment_key.split(":")[0], tx);
      if (previous?.status !== "cancelled" || previous.hash !== retryHash)
        return;
    } else if (retryHash) fail(409, "No cancelled purchase to retry.");
    if (!pack.listed)
      fail(409, "Retries are paused while this component is unlisted.");
    if (process.env.FANFOLD_PAYMENTS === "off")
      fail(
        409,
        "Paid components are unavailable while Fiber payments are off.",
      );
    if (order)
      await tx`UPDATE ff_catalog_orders SET superseded=true WHERE payment_key=${order.payment_key}`;
    const key = `${randomUUID()}:sponsor`;
    await reserve(
      key,
      pack.price,
      tx,
      pack.creator?.startsWith("account:")
        ? pack.creator.slice("account:".length)
        : undefined,
    );
    await tx`INSERT INTO ff_catalog_orders(pack_id,buyer,payment_key) VALUES(${id},${buyer},${key})`;
  });
  return detail(buyer, id);
}

// The shared payment worker observes both nodes and performs the RPCs.
// Decide only held catalog orders; room pledges follow separate rules.
export async function tickCatalog() {
  if (process.env.FANFOLD_PAYMENTS === "off") return;
  await sql.begin(async (tx) => {
    const ready = await tx<{ key: string }[]>`SELECT p.key FROM ff_payments p
      JOIN ff_catalog_orders o ON o.payment_key=p.key AND NOT o.superseded
      JOIN ff_catalog c ON c.id=o.pack_id AND c.price=p.amount
      WHERE p.status='held' AND p.decision IS NULL
        AND p.invoice='Received' AND p.payment='Inflight'
        AND p.deadline>clock_timestamp() + interval '1 second'
      ORDER BY p.created_at LIMIT 12 FOR UPDATE OF p SKIP LOCKED`;
    for (const { key } of ready) await decide(key, "settle", tx);
  });
}

async function readLayers(id: string, studio: string | null) {
  const [row] = await sql`SELECT c.layers FROM ff_catalog c WHERE c.id=${id}
    AND (c.listed OR c.creator=${studio} OR EXISTS (
      SELECT FROM ff_catalog_orders o WHERE o.pack_id=c.id AND o.buyer=${studio} AND NOT o.superseded
    ))`;
  if (!row) fail(404, "Component not found.");
  return PackInputSchema.shape.layers.parse(row.layers);
}

export async function registerCatalog(app: FastifyInstance) {
  await setup();
  app.get("/api/catalog", async (req) => list(await studio(req)));
  app.post("/api/catalog", async (req, reply) => {
    const owner = await studio(req);
    const parsed = PackInputSchema.safeParse(req.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      fail(400, `${issue.path.join(".") || "Component"}: ${issue.message}`);
    }
    const pack = parsed.data;
    if (owner.startsWith("account:"))
      pack.author = `@${owner.slice("account:".length)}`;
    else if (pack.author.startsWith("@"))
      fail(400, "Sign in to publish under a channel handle.");
    const issue = publicationIssue(pack.layers);
    if (issue) fail(400, issue);
    const [row] =
      await sql`INSERT INTO ff_catalog(creator,name,author,description,price,layers)
      VALUES (${owner},${pack.name},${pack.author},${pack.description},${pack.price},${sql.json(pack.layers)})
      RETURNING id`;
    reply.code(201);
    return detail(owner, row.id);
  });
  app.post("/api/catalog/:id/buy", async (req) => {
    const buyer = await studio(req);
    const parsed = purchase.safeParse(req.body);
    if (!parsed.success) fail(400, "Invalid purchase request.");
    return buy(buyer, packId(req), parsed.data.retryHash);
  });
  app.post("/api/catalog/:id/visibility", async (req) => {
    const creator = await studio(req);
    const id = packId(req);
    const parsed = visibility.safeParse(req.body);
    if (!parsed.success) fail(400, "Choose whether to list the component.");
    const [updated] =
      await sql`UPDATE ff_catalog SET listed=${parsed.data.listed}
      WHERE id=${id} AND creator=${creator} RETURNING id`;
    if (!updated) fail(404, "Component not found in your publications.");
    return detail(creator, id);
  });
  app.get("/api/catalog/:id/source", async (req) => {
    const viewer = await studio(req);
    const { id, owned, name, author, description, price } = await detail(
      viewer,
      packId(req),
    );
    if (!owned)
      fail(403, "This component unlocks when Fiber confirms your purchase.");
    return {
      name,
      author,
      description,
      price,
      layers: await readLayers(id, viewer),
    } satisfies PackInput;
  });
  app.get("/api/catalog/:id/preview.svg", async (req, reply) => {
    const personal = z
      .object({ library: z.literal("1") })
      .safeParse(req.query).success;
    const content = preview(
      (
        await readLayers(packId(req), personal ? await studio(req) : null)
      ).filter((layer) => !layer.hidden && layer.opacity !== 0),
    );
    return reply
      .type("image/svg+xml")
      .header("Content-Security-Policy", "default-src 'none'; sandbox")
      .header("X-Content-Type-Options", "nosniff")
      .send(content);
  });
}

// A static, centered contact sheet for 16:9 components. React escapes labels.
// Every element and attribute is selected here. Only validated numeric values,
// hex colors and text enter the SVG. Motion and timing stay in the source.
function polygon(count: number, inner: number) {
  return Array.from({ length: count * 2 }, (_, i) => {
    const angle = (Math.PI * i) / count,
      r = i % 2 ? inner : 50;
    return `${(r * Math.sin(angle)).toFixed(1)},${(-r * Math.cos(angle)).toFixed(1)}`;
  }).join(" ");
}

function sampleLabel(layer: Layer) {
  if (layer.kind === "timer") return "0:15";
  if (layer.kind === "score") return "42";
  if (layer.kind !== "text") return "";
  const values = {
    title: "Title",
    timer: "0:15",
    score: "42",
    count: "6",
    target: "10",
    track: "Orbit",
  };
  return (layer.text || "Title").replace(
    /\{(title|count|target|timer|score|track)\}/g,
    (_, key: keyof typeof values) => values[key],
  );
}

function primitive(layer: Layer) {
  switch (layer.kind) {
    case "box":
      if (layer.plate) {
        return element("path", {
          d: platePath(100, layer.plate),
          stroke: layer.outline,
          strokeWidth: (layer.stroke ?? 0) / (layer.size * 0.16),
        });
      }
      return element("rect", {
        x: -50,
        y: -50,
        width: 100,
        height: 100,
        rx: 5,
      });
    case "line":
      return element("rect", {
        x: -50,
        y: -2.5,
        width: 100,
        height: 5,
        rx: 2.5,
      });
    case "disc":
      return element("circle", { r: 50 });
    case "ring":
      return element("circle", {
        r: 46,
        fill: "none",
        stroke: layer.color,
        strokeWidth: 8,
      });
    case "star":
      return element("polygon", { points: polygon(5, 22) });
    case "burst":
      return element("polygon", { points: polygon(14, 37) });
    case "diamond":
      return element("path", { d: "M0 -50 50 0 0 50 -50 0Z" });
    case "triangle":
      return element("path", { d: "M0 -44 50 44 -50 44Z" });
    case "heart":
      return element("path", {
        d: "M0 46C-7 39 -50 11 -50 -17C-50 -46 -17 -57 0 -33C17 -57 50 -46 50 -17C50 11 7 39 0 46Z",
      });
    case "meter":
      return element(
        "g",
        null,
        element("rect", {
          x: -50,
          y: -5,
          width: 100,
          height: 10,
          rx: 5,
          fill: "#101321",
          stroke: "#ffffff",
        }),
        element("rect", { x: -48, y: -3, width: 63, height: 6, rx: 3 }),
      );
    case "timer":
    case "score":
    case "text":
      return element(
        "text",
        {
          textAnchor: "middle",
          dominantBaseline: "central",
          fontFamily:
            layer.font === "mono"
              ? "monospace"
              : layer.font === "serif"
                ? "Georgia,serif"
                : "Helvetica,Arial,sans-serif",
          fontWeight: layer.weight ?? 900,
          fontSize: 90,
          letterSpacing: (layer.tracking ?? -0.035) * 90,
          stroke: layer.outline,
          strokeWidth: layer.stroke ?? 4,
          paintOrder: "stroke fill",
          strokeLinejoin: "round",
        },
        sampleLabel(layer),
      );
  }
}

// The static catalog has no browser text metrics. Reserve a full em per
// character when fitting text so long donor names stay within the card.
function previewScale(layer: Layer) {
  const scale = layer.size * 0.16;
  if (!layer.fit) return scale;
  const text = sampleLabel(layer);
  if (!text) return scale;
  return Math.min(
    scale,
    (layer.fit.width * 16) / (text.length * 100),
    (layer.fit.height * 9) / 112,
  );
}

// Include rotated edges and allow for wide letters in system fallback fonts.
// Center the artwork, even when it sits in a corner of the original overlay.
function framing(items: Layer[]) {
  if (!items.length) return undefined;
  const x: number[] = [],
    y: number[] = [];
  for (const layer of items) {
    const r = previewScale(layer) * 50;
    const height = layer.kind === "box" && layer.plate ? r / 4 : r;
    const a = ((layer.rotation ?? 0) * Math.PI) / 180;
    const sin = Math.abs(Math.sin(a)),
      cos = Math.abs(Math.cos(a));
    const width = r * Math.max(1, sampleLabel(layer).length * 0.88);
    const dx = width * cos + height * sin,
      dy = width * sin + height * cos;
    x.push(layer.x * 16 - dx, layer.x * 16 + dx);
    y.push(layer.y * 9 - dy, layer.y * 9 + dy);
  }
  const left = Math.min(...x),
    right = Math.max(...x);
  const top = Math.min(...y),
    bottom = Math.max(...y);
  const zoom = Math.min(2, 1440 / (right - left), 810 / (bottom - top));
  return `translate(800 450) scale(${zoom}) translate(${-(left + right) / 2} ${-(top + bottom) / 2})`;
}

function preview(items: Layer[]) {
  return renderToStaticMarkup(
    element(
      "svg",
      {
        xmlns: "http://www.w3.org/2000/svg",
        viewBox: "0 0 1600 900",
      },
      element("rect", { width: 1600, height: 900, fill: "#222139" }),
      element(
        "g",
        { transform: framing(items) },
        ...items.map((l) =>
          element(
            "g",
            {
              fill: l.color,
              opacity: l.opacity ?? 1,
              transform: `translate(${l.x * 16} ${l.y * 9}) rotate(${l.rotation ?? 0}) scale(${previewScale(l)})`,
            },
            primitive(l),
          ),
        ),
      ),
    ),
  );
}
