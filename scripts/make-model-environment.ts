/**
 * make-model-environment.ts
 *
 * Generates the equirectangular studio environment used by every fossil viewer
 * (`public/models/environment.jpg`).
 *
 * Why not model-viewer's built-in `neutral` environment? It is close to
 * radiance-uniform, so it delivers almost no directional information: every
 * surface point receives roughly the same light and a scan reads as a lump.
 * A hand-built sky gives one clear key light, a soft fill and a dark ground,
 * which is what makes form legible — the same reason museum photos use a
 * key light rather than an even lightbox.
 *
 *   npm run models:env
 *
 * LDR on purpose: a 1024×512 JPEG is ~60 kB, versus several MB for an HDR, and
 * the key light here comes from the size of the bright region, not from values
 * above 1.0. Regenerating is deterministic, so the committed file can be
 * rebuilt byte-for-byte.
 */

import fs from "fs";
import path from "path";
import sharp from "sharp";

const WIDTH = 1024;
const HEIGHT = 512;

/** Key light direction, in glTF space (Y up). High and to the left of the default orbit. */
const SUN = { elevation: 46, azimuth: -28 };

function sRGB(linear: number): number {
  const v = Math.min(1, Math.max(0, linear));
  return 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
}

async function main() {
  const outPath = path.join(process.cwd(), "public", "models", "environment.jpg");
  const data = Buffer.alloc(WIDTH * HEIGHT * 3);

  const el = (SUN.elevation * Math.PI) / 180;
  const az = (SUN.azimuth * Math.PI) / 180;
  const sx = Math.sin(el) * Math.cos(az);
  const sy = Math.cos(el);
  const sz = Math.sin(el) * Math.sin(az);

  for (let y = 0; y < HEIGHT; y++) {
    // theta: 0 at the zenith, PI at the nadir
    const theta = ((y + 0.5) / HEIGHT) * Math.PI;
    const up = Math.cos(theta);
    const sinT = Math.sin(theta);

    for (let x = 0; x < WIDTH; x++) {
      const phi = ((x + 0.5) / WIDTH) * Math.PI * 2;
      const dx = sinT * Math.cos(phi);
      const dy = up;
      const dz = sinT * Math.sin(phi);

      // Sky above the horizon, dark studio floor below. The floor is what gives
      // the model a readable light-from-above direction; without it the lower
      // half of every surface is lit as brightly as the top.
      let sky: [number, number, number];
      if (up >= 0) {
        const t = Math.pow(up, 0.8);
        sky = [0.050 + 0.070 * t, 0.052 + 0.072 * t, 0.056 + 0.078 * t];
      } else {
        const t = Math.pow(1 + up, 2.2);
        sky = [0.010 + 0.028 * t, 0.0095 + 0.026 * t, 0.009 + 0.024 * t];
      }

      const dot = Math.max(0, dx * sx + dy * sy + dz * sz);
      // Broad key plus a tight core. The key has to cover a large solid angle:
      // an LDR map cannot exceed white, so a small "sun" carries almost no
      // energy and the shading stays flat.
      const key = 0.9 * Math.pow(dot, 4) + 0.5 * Math.pow(dot, 40);

      const r = sky[0] + key * 1.0;
      const g = sky[1] + key * 0.95;
      const b = sky[2] + key * 0.86;

      const i = (y * WIDTH + x) * 3;
      data[i] = sRGB(r);
      data[i + 1] = sRGB(g);
      data[i + 2] = sRGB(b);
    }
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  await sharp(data, { raw: { width: WIDTH, height: HEIGHT, channels: 3 } })
    .jpeg({ quality: 88, mozjpeg: true })
    .toFile(outPath);

  console.log(`wrote ${path.relative(process.cwd(), outPath)} (${fs.statSync(outPath).size} bytes)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
