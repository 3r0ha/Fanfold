import { type Banner, placements } from "../shared/banner.ts";

type Slot = Banner["placement"];
type Size = { width: number; height: number };

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

// Art renders the stream in 16:9. Preserve fractional slot edges at 1080p.
// The suggested export is the smallest integral multiple of the exact ratio
// that covers the slot at 1080p, within the image importer's 2048px limit.
export function slotSize(id: Slot) {
  const box = placements[id];
  const w = 16 * box.width;
  const h = 9 * box.height;
  const divisor = gcd(w, h);
  const x = w / divisor;
  const y = h / divisor;
  const width = (1920 * box.width) / 100;
  const height = (1080 * box.height) / 100;
  const factor = Math.min(
    Math.ceil(width / x),
    Math.floor(2048 / Math.max(x, y)),
  );
  return {
    width,
    height,
    ratio: `${x}:${y}`,
    suggested: { width: factor * x, height: factor * y },
  };
}

// Match SVG xMidYMid meet. Transparent padding is part of the image.
export function bannerFit(id: Slot, source: Size) {
  if (
    !Number.isSafeInteger(source.width) ||
    !Number.isSafeInteger(source.height) ||
    source.width < 1 ||
    source.height < 1
  )
    return undefined;
  const slot = slotSize(id);
  const box = placements[id];
  const scale = Math.min(
    slot.width / source.width,
    slot.height / source.height,
  );
  const width = source.width * scale;
  const height = source.height * scale;
  const w = (width / slot.width) * box.width;
  const h = (height / slot.height) * box.height;
  const fill = (width * height) / (slot.width * slot.height);
  return {
    width,
    height,
    fill,
    scale,
    phone: { width: width * (360 / 1920), height: height * (360 / 1920) },
    rect: {
      x: box.x + (box.width - w) / 2,
      y: box.y + (box.height - h) / 2,
      width: w,
      height: h,
    },
  };
}

export function previewFrameError(file: Pick<File, "type" | "size">) {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type))
    return "Choose a PNG, JPEG or WebP frame.";
  if (!file.size || file.size > 24 * 1024 * 1024)
    return "Choose a frame up to 24 MB.";
}

// Crop the reference frame, never the banner. Keep the 16:9 area centred.
export function frameCrop({ width, height }: Size) {
  const w = Math.min(width, (height * 16) / 9);
  const h = Math.min(height, (width * 9) / 16);
  return {
    left: (width - w) / 2,
    top: (height - h) / 2,
    width: w,
    height: h,
    cropped: width * 9 !== height * 16,
  };
}
