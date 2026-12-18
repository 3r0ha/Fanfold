import { PNG } from "pngjs";
// Asymmetric, detailed fixture. Lower strip in a 640 × 360 programme with
// a 4:1 creative has a width of 345.6 px and starts at x=147.2, y=259.2.
export function bannerSample() {
  const png = new PNG({ width: 344, height: 86, fill: true });
  const rgb = Buffer.alloc(640 * 360 * 3, 45);
  for (let y = 0; y < png.height; y++)
    for (let x = 0; x < png.width; x++) {
      const k = (y * png.width + x) * 4;
      const box =
        (Math.floor(x / 16) * 7 +
          Math.floor(y / 11) * 5 +
          Math.floor(x / 29) * Math.floor(y / 18)) %
        9;
      const ink = box < 3;
      png.data[k] = ink ? 234 : 30 + box * 8;
      png.data[k + 1] = ink ? 241 : 42;
      png.data[k + 2] = ink ? 103 : 245;
      png.data[k + 3] = 255;
      rgb.set(png.data.subarray(k, k + 3), ((259 + y) * 640 + 148 + x) * 3);
    }
  return { png, frame: rgb };
}
