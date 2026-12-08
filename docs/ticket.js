// Draws one todo ticket for a 2-inch (58 mm paper) thermal printer.
//
// The ticket is exactly 2.5 inches long: 508 dot rows at 203 dpi, 384 dots
// wide. It is drawn here, on the phone, and sent to the Mac as packed 1-bit
// rows, so the Mac only has to move bytes to the printer.
//
// Layout, top to bottom:
//   [ ]  Title in bold, up to two lines
//        Description, up to three lines
//   ─────────────────────────────────────
//   NOTES                          Dec 8
//   · · · · · · · · · · · · · · · · · · ·   dotted lines to write on
//   · · · · · · · · · · · · · · · · · · ·

export const DPI = 203;
export const WIDTH = 384;
export const HEIGHT = Math.round(2.5 * DPI); // 508 rows = 2.5 in

const mm = (v) => Math.round((v / 25.4) * DPI);

// Blank paper above and below the drawing. The Mac trims up to the top
// margin and feeds the same amount after, so the strip still tears off at
// exactly 2.5 inches with the printhead-to-tear-bar gap absorbed.
export const TOP = mm(7);
const BOTTOM = mm(4);
const SIDE = mm(2);

const FONT = '-apple-system, "Helvetica Neue", Helvetica, Arial, sans-serif';
const BOX = mm(7);
const GAP = mm(2);
const LINE_PITCH = mm(6.5); // room for ordinary handwriting

/** Breaks text into lines no wider than `width`, splitting long words if it must. */
function wrap(ctx, text, width) {
  const lines = [];
  for (const para of text.split(/\n+/)) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const tryLine = line ? `${line} ${word}` : word;
      if (ctx.measureText(tryLine).width <= width) {
        line = tryLine;
        continue;
      }
      if (line) lines.push(line);
      // A single word wider than the column is broken between letters.
      line = "";
      for (const ch of word) {
        if (ctx.measureText(line + ch).width > width && line) {
          lines.push(line);
          line = ch;
        } else {
          line += ch;
        }
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

/** Keeps at most `max` lines, ending the last with an ellipsis if text was cut. */
function clamp(ctx, lines, max, width) {
  if (lines.length <= max) return lines;
  const kept = lines.slice(0, max);
  let last = kept[max - 1];
  while (last && ctx.measureText(`${last}…`).width > width) last = last.slice(0, -1);
  kept[max - 1] = `${last.trimEnd()}…`;
  return kept;
}

/**
 * Draws the ticket on a new canvas and returns it. White background, black
 * ink, ready to threshold.
 */
export function drawTicket({ title, description = "", date = new Date() }) {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.fillStyle = "#000";
  ctx.strokeStyle = "#000";
  ctx.textBaseline = "alphabetic";

  // Checkbox, top left.
  const box = { x: SIDE + 2, y: TOP + 2, s: BOX - 4 };
  ctx.lineWidth = 4;
  roundRect(ctx, box.x, box.y, box.s, box.s, 6);
  ctx.stroke();

  // Title beside the box, shrinking from 40 to 30 px before it wraps to a
  // second line and is cut.
  const titleX = SIDE + BOX + GAP;
  const titleW = WIDTH - titleX - SIDE;
  let size = 40;
  let lines;
  for (; size >= 30; size -= 2) {
    ctx.font = `700 ${size}px ${FONT}`;
    lines = wrap(ctx, title, titleW);
    if (lines.length <= 2 && lines.every((l) => ctx.measureText(l).width <= titleW)) break;
  }
  size = Math.max(size, 30);
  ctx.font = `700 ${size}px ${FONT}`;
  lines = clamp(ctx, wrap(ctx, title, titleW), 2, titleW);
  const titleLead = Math.round(size * 1.15);
  // First baseline sits so a one-line title is centred on the box.
  let y = box.y + box.s / 2 + Math.round(size * 0.36);
  for (const line of lines) {
    ctx.fillText(line, titleX, y);
    y += titleLead;
  }
  y = Math.max(y - titleLead + Math.round(size * 0.3), box.y + box.s) + GAP;

  // Description, full width under the title.
  const desc = description.trim();
  if (desc) {
    const dSize = 24;
    ctx.font = `400 ${dSize}px ${FONT}`;
    const dLines = clamp(ctx, wrap(ctx, desc, WIDTH - 2 * SIDE), 3, WIDTH - 2 * SIDE);
    y += dSize;
    for (const line of dLines) {
      ctx.fillText(line, SIDE, y);
      y += Math.round(dSize * 1.25);
    }
    y -= Math.round(dSize * 1.25) - Math.round(dSize * 0.35);
  }

  // Rule, then the notes heading with the date opposite it.
  y += GAP;
  ctx.fillRect(SIDE, y, WIDTH - 2 * SIDE, 2);
  y += GAP + 18;
  ctx.font = `700 18px ${FONT}`;
  drawSpaced(ctx, "NOTES", SIDE, y, 2);
  ctx.font = `400 18px ${FONT}`;
  const stamp = date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  ctx.textAlign = "right";
  ctx.fillText(stamp, WIDTH - SIDE, y);
  ctx.textAlign = "left";

  // Dotted writing lines down to the bottom margin. Dots rather than solid
  // lines: they guide the pen without competing with what is written.
  const bottom = HEIGHT - BOTTOM;
  for (let ly = y + mm(6); ly <= bottom; ly += LINE_PITCH) {
    for (let x = SIDE; x < WIDTH - SIDE; x += 8) ctx.fillRect(x, ly - 1, 3, 3);
  }

  return canvas;
}

function drawSpaced(ctx, text, x, y, spacing) {
  for (const ch of text) {
    ctx.fillText(ch, x, y);
    x += ctx.measureText(ch).width + spacing;
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * Packs the canvas into 1-bit rows, most significant bit first, 1 = black.
 * Anything darker than mid grey is ink, which keeps antialiased text crisp
 * instead of fattening it. Returns base64.
 */
export function packBits(canvas) {
  const { width, height } = canvas;
  const data = canvas.getContext("2d").getImageData(0, 0, width, height).data;
  const stride = Math.ceil(width / 8);
  const out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      if ((data[i] + data[i + 1] + data[i + 2]) / 3 < 128) {
        out[y * stride + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }
  let bin = "";
  for (let i = 0; i < out.length; i += 0x8000) {
    bin += String.fromCharCode(...out.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}
