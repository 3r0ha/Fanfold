import qrcode from "qrcode-generator";
import { z } from "zod";
import { BannerSchema } from "../shared/banner.ts";
import { BriefSchema } from "../shared/partners.ts";

// Exact full-frame ratio (256:135), at the media library's maximum width.
export const artworkSize = { width: 2048, height: 1080 };

export function bannerDestination(input: string) {
  const raw = input.trim();
  if (!/^https:\/\/[^/?#]/i.test(raw)) return;
  const result = BriefSchema.shape.destination.safeParse(raw);
  return result.success ? result.data : undefined;
}

export function visitCode(origin: string, campaignId: string) {
  const id = z.uuidv4().parse(campaignId).toLowerCase();
  const url = new URL(`/#partners/visit/${id}`, origin);
  const code = qrcode(0, "Q");
  code.addData(url.href);
  code.make();
  const count = code.getModuleCount();
  // Four white modules on all sides. Never scale or interpolate the cells.
  const pitch = Math.floor(768 / (count + 8));
  const offset = Math.floor((count * pitch) / 2);
  return function paint(
    ctx: Pick<CanvasRenderingContext2D, "fillRect" | "fillStyle">,
  ) {
    ctx.fillStyle = "#fff";
    ctx.fillRect(1240, 0, 808, 1080);
    ctx.fillStyle = "#000";
    for (let row = 0; row < count; row++) {
      for (let col = 0; col < count; col++) {
        if (code.isDark(row, col))
          ctx.fillRect(
            1644 - offset + col * pitch,
            478 - offset + row * pitch,
            pitch,
            pitch,
          );
      }
    }
  };
}

// Keep words together when possible. A long product name or a line with
// no spaces can still break between graphemes without splitting an emoji.
export function headlineLines(text: string, fits: (line: string) => boolean) {
  const lines: string[] = [];
  let line = "";
  for (const word of text.trim().split(/\s+/u)) {
    const next = line ? `${line} ${word}` : word;
    if (fits(next)) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    line = word;
    if (fits(word)) continue;
    line = "";
    for (const { segment } of new Intl.Segmenter().segment(word)) {
      if (line && !fits(line + segment)) {
        lines.push(line);
        line = "";
      }
      line += segment;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export function inkFor(color: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const value = Number.parseInt(color.slice(i, i + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return r * 0.2126 + g * 0.7152 + b * 0.0722 > 0.179 ? "#000" : "#fff";
}

export function drawArtwork(
  ctx: CanvasRenderingContext2D,
  paintCode: ReturnType<typeof visitCode>,
  brand: string,
  headline: string,
  color: string,
  domain: string,
) {
  const font = (size: number, weight: number) => {
    ctx.font = `${weight} ${size}px "Archivo Variable", Arial, sans-serif`;
    ctx.letterSpacing = `${-size * 0.024}px`;
  };
  const width = (line: string) => ctx.measureText(line).width;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1240, 1080);
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillStyle = inkFor(color);
  font(66, 620);
  ctx.fillText(brand || "Your brand", 80, 134, 1080);
  ctx.fillRect(80, 224, 1080, 5);

  // Find the largest readable size in a few passes. Prefer shrinking
  // ordinary words over splitting them across lines.
  const copy = headline || "Your headline";
  const words = copy.split(/\s+/u);
  let low = 40;
  let high = 184;
  while (low < high) {
    const size = Math.ceil((low + high) / 2);
    font(size, 810);
    const fits = (line: string) => width(line) <= 1080;
    if (
      (size > 72 && !words.every(fits)) ||
      headlineLines(copy, fits).length * size * 1.08 > 558
    )
      high = size - 1;
    else low = size;
  }
  font(low, 810);
  const lines = headlineLines(copy, (line) => width(line) <= 1080);
  lines.forEach((line, i) => {
    ctx.fillText(
      line,
      80,
      545 + (i - (lines.length - 1) / 2) * low * 1.08,
      1080,
    );
  });

  font(64, 650);
  ctx.fillText("Scan to visit", 80, 944);
  const start = 136 + width("Scan to visit");
  ctx.fillRect(start, 934, 1140 - start, 14);
  ctx.beginPath();
  ctx.moveTo(1080, 877);
  ctx.lineTo(1144, 941);
  ctx.lineTo(1080, 1005);
  ctx.strokeStyle = ctx.fillStyle;
  ctx.lineWidth = 14;
  ctx.stroke();

  paintCode(ctx);
  font(55, 650);
  ctx.textAlign = "center";
  // Never cut a hostname short or hide its suffix behind an ellipsis.
  if (domain && width(domain) < 1250) ctx.fillText(domain, 1644, 944, 714);
}

export async function uploadArtwork(
  canvas: Pick<HTMLCanvasElement, "toBlob">,
  signal: AbortSignal,
) {
  const png = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png"),
  );
  signal.throwIfAborted();
  if (png?.type !== "image/png" || !png.size || png.size > 4 * 1024 * 1024)
    throw Error("Invalid banner image.");
  const response = await fetch("/api/media/image", {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: png,
    signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
  });
  if (!response.ok) throw Error("Upload failed.");
  const { id } = await response.json();
  signal.throwIfAborted();
  return BannerSchema.parse({ asset: id, placement: "full" });
}
