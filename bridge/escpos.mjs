// ESC/POS over BLE for the "print pod" class of 2-inch thermal printers
// (D20, DP-L1S, LuckP and rebrands). Ported from SpellMaster's driver.
//
// They carry standard ESC/POS raster on a transparent serial characteristic,
// wrapped in a vendor enable/stop pair. The wrong pair prints nothing and
// reports no error, so it is the `variant` setting rather than a guess.

const ENABLE = {
  luck: [0x10, 0xff, 0xf1, 0x03],
  aiyin: [0x10, 0xff, 0xfe, 0x01],
  plain: [],
};
const STOP = {
  luck: [0x10, 0xff, 0xf1, 0x45],
  aiyin: [0x10, 0xff, 0xfe, 0x45],
  plain: [],
};

export const DPI = 203;
export const mmToDots = (mm) => Math.max(0, Math.round((mm / 25.4) * DPI));

/** Maps a 1-5 density onto the printer's light / normal / dark. */
const densityLevel = (d) => (d <= 2 ? 0 : d >= 4 ? 2 : 1);

function feed(dots) {
  const out = [];
  for (let left = Math.round(dots); left > 0; left -= 255) out.push(0x1b, 0x4a, Math.min(255, left));
  return out;
}

const isBlank = (row) => row.every((b) => b === 0);

/**
 * Turns a ticket into the bytes for one job.
 *
 * `bits` is the ticket as packed 1-bit rows (MSB first, 1 = black), exactly
 * as long as the strip should be once torn off. The paper between the
 * printhead and the tear bar (`tearGapMm`) is blank when the job starts, so
 * up to that many blank rows are trimmed from the top and fed after instead:
 * the whole ticket clears the tear bar and the strip is still the intended
 * length.
 */
export function buildJob({ bits, width, height, topMargin }, printer) {
  const srcStride = Math.ceil(width / 8);
  const stride = Math.ceil(printer.widthDots / 8);
  const offset = Math.max(0, Math.floor((printer.widthDots - width) / 2));

  let rows = [];
  for (let y = 0; y < height; y += 1) {
    const src = bits.subarray(y * srcStride, (y + 1) * srcStride);
    const row = new Uint8Array(stride);
    for (let x = 0; x < width; x += 1) {
      if (src[x >> 3] & (0x80 >> (x & 7))) {
        const dot = x + offset;
        if (dot < printer.widthDots) row[dot >> 3] |= 0x80 >> (dot & 7);
      }
    }
    rows.push(row);
  }

  let leading = 0;
  while (leading < rows.length && isBlank(rows[leading])) leading += 1;
  let trailing = 0;
  while (trailing < rows.length - leading && isBlank(rows[rows.length - 1 - trailing])) trailing += 1;

  const gap = mmToDots(printer.tearGapMm);
  const trim = Math.min(gap, leading, topMargin ?? leading);
  rows = rows.slice(trim);

  // These printers drop a trailing partial group of 8 rows, so pad to 8
  // with blank rows and take the padding out of the feed.
  const pad = (8 - (rows.length % 8)) % 8;
  for (let i = 0; i < pad; i += 1) rows.push(new Uint8Array(stride));

  // Feed back what was trimmed. If the tear gap is wider than the blank
  // margins can absorb, feed more: a strip a little long beats one torn
  // through the last line.
  const shortfall = Math.max(0, gap - trim - trailing);
  const feedDots = Math.max(0, trim - pad) + shortfall;

  const header = [0x1d, 0x76, 0x30, 0, stride & 0xff, stride >> 8, rows.length & 0xff, rows.length >> 8];
  const raster = Buffer.alloc(rows.length * stride);
  rows.forEach((r, i) => raster.set(r, i * stride));

  return Buffer.concat([
    Buffer.from([0x1b, 0x40]), // ESC @ reset
    Buffer.from([0x10, 0xff, 0x10, 0x00, densityLevel(printer.density)]),
    Buffer.alloc(12), // wake
    Buffer.from(ENABLE[printer.variant] ?? []),
    Buffer.from(header),
    raster,
    Buffer.from(feed(feedDots)),
    Buffer.from(STOP[printer.variant] ?? []),
  ]);
}

/** Recognised end-of-job acknowledgements. */
export function isJobAck(buf) {
  if (!buf.length) return false;
  if (buf[0] === 0xaa) return true;
  return buf.toString("latin1").trim().toUpperCase().startsWith("OK");
}
