import { PNG } from "pngjs";
import { type Banner, placements } from "../shared/banner.ts";

type Patch = {
  x: number;
  y: number;
  r: number;
  g: number;
  b: number;
  uncertainty: number;
  region: number;
  row: number;
  column: number;
  edge: boolean;
};

const absent = () => false;

export function verifiableBanner(
  bytes: Uint8Array,
  placement: Banner["placement"],
) {
  return createBannerDetector(bytes, placement, 640, 360) !== absent;
}

// A mean over the source area corresponding to a small output pixel block.
// Transparent RGB bytes carry no evidence. For partially transparent edges
// allow the unknown video underneath to range from black to white.
function sample(image: PNG, x: number, y: number, size: number) {
  let r = 0,
    g = 0,
    b = 0,
    alpha = 0;
  for (let j = Math.floor(y); j < y + size && j < image.height; j++) {
    const dy = Math.min(j + 1, y + size) - Math.max(j, y);
    for (let i = Math.floor(x); i < x + size && i < image.width; i++) {
      const dx = Math.min(i + 1, x + size) - Math.max(i, x);
      const k = 4 * (j * image.width + i);
      const a = (dx * dy * image.data[k + 3]) / 255;
      alpha += a;
      r += image.data[k] * a;
      g += image.data[k + 1] * a;
      b += image.data[k + 2] * a;
    }
  }
  const area = size * size;
  if (alpha < 0.78 * area) return;
  const uncertainty = 127.5 * (1 - alpha / area);
  return {
    r: r / area + uncertainty,
    g: g / area + uncertainty,
    b: b / area + uncertainty,
    uncertainty,
  };
}

function difference(r: number, g: number, b: number) {
  // Codecs tend to preserve brightness more closely than chroma.
  return (
    (Math.abs(r) + Math.abs(g) + Math.abs(b) + Math.abs(r + 2 * g + b)) / 7
  );
}

// Build once per approved PNG. This is a match for the visible pixels at the
// agreed placement. It does not authenticate the stream, its source or timing.
export function createBannerDetector(
  png: Uint8Array,
  placement: Banner["placement"],
  width: number,
  height: number,
): (rgb: Uint8Array) => boolean {
  const box = placements[placement];
  if (
    !box ||
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 64 ||
    height < 36 ||
    png.length < 45
  )
    return absent;
  let image: PNG;
  try {
    const bytes = Buffer.from(png.buffer, png.byteOffset, png.byteLength);
    // ff_media images are normalized by image-worker before storage.
    if (bytes.readUInt32BE(16) > 2048 || bytes.readUInt32BE(20) > 2048)
      return absent;
    image = PNG.sync.read(bytes, { checkCRC: true });
  } catch {
    return absent;
  }

  // Mirror the two xMidYMid meet transforms in Art.tsx. Both the outer
  // 16:9 player and the uploaded artwork can have unused margins.
  const canvas = Math.min(width / 16, height / 9);
  const cx = width / 2 + (canvas * 16 * (box.x + box.width / 2 - 50)) / 100;
  const cy = height / 2 + (canvas * 9 * (box.y + box.height / 2 - 50)) / 100;
  const scale =
    (canvas *
      Math.min(
        (16 * box.width) / image.width,
        (9 * box.height) / image.height,
      )) /
    100;
  const w = image.width * scale,
    h = image.height * scale;
  const size = Math.max(2, Math.round(canvas / 10));
  const cols = Math.floor((w - 2) / size),
    rows = Math.floor((h - 2) / size);
  if (cols < 6 || rows < 6) return absent;
  const regionsX = Math.min(12, Math.floor(cols / 5));
  const regionsY = Math.min(8, Math.floor(rows / 5));
  const counts = new Uint16Array(regionsX * regionsY);
  const patches: Patch[] = [];
  const details: [Patch, Patch][] = [];
  const above: (Patch | undefined)[] = [];
  // Count separated transitions. Two sides of a plain rectangle or a
  // single stripe can yield many high-contrast pixels but little identity.
  const vertical = new Uint16Array(cols);
  const lastRow = new Int16Array(cols).fill(-2);
  let busyRows = 0;
  function edge(p: Patch, q: Patch) {
    if (difference(p.r - q.r, p.g - q.g, p.b - q.b) < 24) return false;
    p.edge = q.edge = true;
    details.push([q, p]);
    return true;
  }
  for (let j = 0; j < rows; j++) {
    let left: Patch | undefined;
    let horizontal = 0,
      lastColumn = -2;
    for (let i = 0; i < cols; i++) {
      const x = Math.round(cx + (i - cols / 2) * size);
      const y = Math.round(cy + (j - rows / 2) * size);
      const color = sample(
        image,
        (x - cx + w / 2) / scale,
        (y - cy + h / 2) / scale,
        size / scale,
      );
      if (!color) {
        above[i] = left = undefined;
        continue;
      }
      const region =
        Math.floor((j * regionsY) / rows) * regionsX +
        Math.floor((i * regionsX) / cols);
      const p = { x, y, region, row: j, column: i, edge: false, ...color };
      const top = above[i];
      if (left && edge(p, left)) {
        if (i - lastColumn > 1) horizontal++;
        lastColumn = i;
      }
      if (top && edge(p, top)) {
        if (j - lastRow[i] > 1) vertical[i]++;
        lastRow[i] = j;
      }
      counts[region]++;
      patches.push(p);
      above[i] = left = p;
    }
    if (horizontal >= 3) busyRows++;
  }

  // Require a useful area with detail in both directions. A single flat
  // rectangle, stripe or tiny watermark is too ambiguous to confirm.
  const n = patches.length;
  if (
    n < Math.max(90, cols * rows * 0.12) ||
    busyRows < 2 ||
    vertical.filter((count) => count >= 3).length < 2 ||
    details.length < Math.max(32, 3 * Math.sqrt(n), n * 0.025)
  )
    return absent;

  const probes = details.filter(
    (_, i) => i % Math.ceil(details.length / 160) === 0,
  );
  const misses = new Uint16Array(counts.length);
  const rowMisses = new Uint16Array(rows),
    columnMisses = new Uint16Array(cols);
  const stride = 3 * width;
  const area = size * size;
  const shift = size;

  return (rgb) => {
    if (rgb.length !== stride * height) return false;
    function pixel(p: Patch, dx: number, dy: number, zoom: number) {
      const x = p.x + Math.round(dx + (p.x + size / 2 - cx) * zoom);
      const y = p.y + Math.round(dy + (p.y + size / 2 - cy) * zoom);
      if (x < 0 || y < 0 || x + size > width || y + size > height) return -1;
      let r = 0,
        g = 0,
        b = 0;
      for (let j = 0; j < size; j++) {
        let k = (y + j) * stride + x * 3;
        for (let i = 0; i < size; i++, k += 3) {
          r += rgb[k];
          g += rgb[k + 1];
          b += rgb[k + 2];
        }
      }
      return ((r / area) << 16) | ((g / area) << 8) | (b / area);
    }
    function error(p: Patch, color: number) {
      if (color < 0) return 255;
      const dr = (color >> 16) - p.r,
        dg = ((color >> 8) & 255) - p.g,
        db = (color & 255) - p.b;
      const diff = Math.max(
        difference(dr, dg, db),
        0.6 * Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db)),
      );
      return Math.max(0, diff - p.uncertainty);
    }

    // Fit one rigid placement to the distinctive patches. Never move
    // individual patches independently to work around an obstruction.
    let best = 22 * probes.length;
    let offsetX = 0,
      offsetY = 0,
      magnification = 0;
    const tryOffset = (dx: number, dy: number, zoom: number) => {
      let cost = 0;
      for (const pair of probes) {
        const p = pair[1];
        cost += error(p, pixel(p, dx, dy, zoom));
        if (cost >= best) return;
      }
      best = cost;
      offsetX = dx;
      offsetY = dy;
      magnification = zoom;
    };
    for (let z = -4; z <= 4; z++)
      for (let dy = -shift; dy <= shift; dy++)
        for (let dx = -shift; dx <= shift; dx++) tryOffset(dx, dy, z / 200);
    // Fractional alignment matters most for small, high-contrast type.
    const x = offsetX,
      y = offsetY;
    if (best > 6 * probes.length)
      for (let z = -4; z <= 4; z++)
        for (let dy = y - 0.5; dy <= y + 0.5; dy += 0.25)
          for (let dx = x - 0.5; dx <= x + 0.5; dx += 0.25)
            tryOffset(dx, dy, z / 200);
    if (best >= 22 * probes.length) return false;
    // A flat field can be close to every color of a low-contrast ad.
    // Require aligned, similarly strong changes between adjacent patches.
    const read = (p: Patch) => pixel(p, offsetX, offsetY, magnification);
    let dot = 0,
      expected = 0,
      seen = 0;
    for (const [a, b] of probes) {
      const first = read(a),
        second = read(b);
      if (first < 0 || second < 0) return false;
      const dr = a.r - b.r,
        dg = a.g - b.g,
        db = a.b - b.b;
      const r = (first >> 16) - (second >> 16);
      const g = ((first >> 8) & 255) - ((second >> 8) & 255);
      const bDelta = (first & 255) - (second & 255);
      dot += dr * r + dg * g + db * bDelta;
      expected += dr * dr + dg * dg + db * db;
      seen += r * r + g * g + bDelta * bDelta;
    }
    if (dot < 0.45 * expected || dot < 0.74 * Math.sqrt(expected * seen))
      return false;
    misses.fill(0);
    rowMisses.fill(0);
    columnMisses.fill(0);
    let total = 0,
      bad = 0;
    for (const p of patches) {
      const e = error(p, read(p));
      total += e;
      // Chroma bleed and fractional resampling mainly affect edges.
      if (e > (p.edge ? 40 : 16)) {
        if (++bad > 0.045 * n) return false;
        // Narrow strips at the edges are easily diluted across regions.
        const weight = p.edge ? 1 : 2;
        rowMisses[p.row] += weight;
        columnMisses[p.column] += weight;
        if (
          rowMisses[p.row] > 0.7 * cols ||
          columnMisses[p.column] > 0.7 * rows
        )
          return false;
        // A missing corner can be almost invisible to a global average.
        misses[p.region] += e > 75 ? 2 : 1;
        if (misses[p.region] > Math.max(3, 0.16 * counts[p.region]))
          return false;
      }
    }
    return total / n <= 14;
  };
}
