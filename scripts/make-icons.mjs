// Draws the app icon (a ticked checkbox) into docs/icons/.
//
//   node scripts/make-icons.mjs
//
// No image libraries: every shape is a signed distance field, which gives
// clean antialiased edges at any size, and the PNG is encoded by hand.
//
// - apple-touch-icon.png  180, full bleed (iOS rounds the corners itself)
// - icon-192/512.png       rounded plate with transparent corners
// - maskable-512.png       full bleed, art inside the 80% safe circle
// - favicon.svg

import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";

const OUT = new URL("../docs/icons/", import.meta.url);
mkdirSync(OUT, { recursive: true });

const BG = [31, 111, 74];   // deep green
const FG = [255, 255, 255];

// Art in a 0..1 square.
const BOX = { cx: 0.45, cy: 0.55, h: 0.25, r: 0.07, w: 0.065 };
const CHECK = [[0.33, 0.55], [0.45, 0.67], [0.79, 0.27]];
const CHECK_W = 0.095;
const CHECK_GAP = 0.05; // background moat that lets the tick break through the box

// --------------------------------------------------------------- geometry

function sdRoundBox(x, y, cx, cy, h, r) {
  const qx = Math.abs(x - cx) - h + r;
  const qy = Math.abs(y - cy) - h + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function sdSegment(x, y, [ax, ay], [bx, by]) {
  const px = x - ax, py = y - ay, dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - dx * t, py - dy * t);
}

function sdCheck(x, y) {
  return Math.min(sdSegment(x, y, CHECK[0], CHECK[1]), sdSegment(x, y, CHECK[1], CHECK[2]));
}

/** Coverage 0..1 from a distance measured in pixels. */
const cover = (dPx) => Math.max(0, Math.min(1, 0.5 - dPx));

function render(size, { scale = 1, plate = false }) {
  const px = Buffer.alloc(size * size * 4);
  for (let j = 0; j < size; j += 1) {
    for (let i = 0; i < size; i += 1) {
      // Pixel centre in unit space, with the art scaled about the middle.
      const u = ((i + 0.5) / size - 0.5) / scale + 0.5;
      const v = ((j + 0.5) / size - 0.5) / scale + 0.5;
      const unit = size * scale; // pixels per art unit

      const ring = Math.abs(sdRoundBox(u, v, BOX.cx, BOX.cy, BOX.h, BOX.r)) - BOX.w / 2;
      const check = sdCheck(u, v) - CHECK_W / 2;
      // Only the long stroke, where it leaves the box, cuts through the ring.
      const moat = sdSegment(u, v, CHECK[1], CHECK[2]) - CHECK_W / 2 - CHECK_GAP;

      let ink = cover(ring * unit) * (1 - cover(moat * unit));
      ink = Math.max(ink, cover(check * unit));

      let alpha = 1;
      if (plate) {
        // Plate in un-scaled unit space, corner radius like iOS.
        const pu = (i + 0.5) / size, pv = (j + 0.5) / size;
        alpha = cover(sdRoundBox(pu, pv, 0.5, 0.5, 0.5, 0.22) * size);
      }

      const k = (j * size + i) * 4;
      for (let c = 0; c < 3; c += 1) px[k + c] = Math.round(BG[c] + (FG[c] - BG[c]) * ink);
      px[k + 3] = Math.round(alpha * 255);
    }
  }
  return png(size, px);
}

// -------------------------------------------------------------------- PNG

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y += 1) rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ------------------------------------------------------------------ write

const write = (name, data) => writeFileSync(new URL(name, OUT), data);

write("apple-touch-icon.png", render(180, { scale: 0.95 }));
write("icon-192.png", render(192, { plate: true }));
write("icon-512.png", render(512, { plate: true }));
write("maskable-512.png", render(512, { scale: 0.8 }));

const hex = (c) => `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
const d = (n) => +(n * 100).toFixed(2);
write("favicon.svg", `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <rect width="100" height="100" rx="22" fill="${hex(BG)}"/>
  <rect x="${d(BOX.cx - BOX.h + BOX.w / 2)}" y="${d(BOX.cy - BOX.h + BOX.w / 2)}" width="${d(2 * BOX.h - BOX.w)}" height="${d(2 * BOX.h - BOX.w)}" rx="${d(BOX.r - BOX.w / 2)}" fill="none" stroke="#fff" stroke-width="${d(BOX.w)}"/>
  <polyline points="${CHECK.slice(1).map(([x, y]) => `${d(x)},${d(y)}`).join(" ")}" fill="none" stroke="${hex(BG)}" stroke-width="${d(CHECK_W + 2 * CHECK_GAP)}" stroke-linecap="round" stroke-linejoin="round"/>
  <polyline points="${CHECK.map(([x, y]) => `${d(x)},${d(y)}`).join(" ")}" fill="none" stroke="#fff" stroke-width="${d(CHECK_W)}" stroke-linecap="round" stroke-linejoin="round"/>
</svg>
`);

console.log("Icons written to docs/icons/");
