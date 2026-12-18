import { parentPort, workerData } from "node:worker_threads";
import { inflateSync } from "node:zlib";
import { PNG } from "pngjs";

function normalize(bytes: Buffer) {
  // Bound allocation before decoding the bitmap, including Adam7 PNGs.
  if (
    bytes.length < 45 ||
    bytes.readUInt32BE(8) !== 13 ||
    bytes.toString("latin1", 12, 16) !== "IHDR"
  )
    throw Error("Missing PNG header.");
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (!width || !height || width > 2048 || height > 2048)
    throw Error("Invalid PNG dimensions.");
  const compressed: Buffer[] = [];
  for (let offset = 33; offset + 12 <= bytes.length;) {
    const type = bytes.toString("latin1", offset + 4, offset + 8);
    const length = bytes.readUInt32BE(offset);
    if (type === "IHDR" || offset + length + 12 > bytes.length)
      throw Error("Invalid chunk.");
    if (type === "IEND") break;
    if (type === "IDAT" && bytes[28] === 1)
      compressed.push(bytes.subarray(offset + 8, offset + 8 + length));
    offset += length + 12;
  }
  if (compressed.length) {
    // At most eight bytes per pixel and one filter byte per pass per row.
    inflateSync(Buffer.concat(compressed), {
      maxOutputLength: height * (8 * width + 7),
    });
  }
  const png = PNG.sync.read(bytes, { checkCRC: true });
  if (
    png.width !== width ||
    png.height !== height ||
    png.data.length !== 4 * width * height
  )
    throw Error("Invalid pixel data.");
  // Store clean RGBA pixels without filenames, text chunks or appended data.
  png.gamma = 0;
  const data = PNG.sync.write(png, { deflateLevel: 6 });
  return { width, height, data };
}

if (parentPort) parentPort.postMessage(normalize(Buffer.from(workerData)));
