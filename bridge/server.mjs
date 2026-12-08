// Todo Printer: receives tickets from the phone and prints them.
//
//   POST /print   (Bearer key)  { title, description, width, height, topMargin, bits }
//   GET  /health                { ok, printer, queued }
//
// Listens on 127.0.0.1 only; the phone reaches it through a Cloudflare Tunnel.
// Jobs are written to disk before they are acknowledged, so a todo added while
// the printer is off is printed when it comes back.

import { createServer } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { buildJob } from "./escpos.mjs";
import { Printer } from "./printer.mjs";

const DATA = process.env.TODO_PRINTER_DATA || join(homedir(), "Library", "Application Support", "Todo Printer");
const CONFIG = join(DATA, "config.json");
const QUEUE = join(DATA, "queue.json");
mkdirSync(DATA, { recursive: true });

const DEFAULTS = {
  port: 8787,
  origins: ["https://todo.mgriffioen.com"],
  printer: {
    // Leave id null to use the first printer whose name starts with one of
    // these, or that advertises the ff00 service. Set it to pin one printer.
    id: null,
    names: ["D2", "DP-", "LuckP", "MPT"],
    // luck, aiyin or plain: if nothing prints, try the next one.
    variant: "luck",
    widthDots: 384,
    density: 3,
    // Distance from the printhead to the tear bar.
    tearGapMm: 7,
  },
};

function loadConfig() {
  const saved = existsSync(CONFIG) ? JSON.parse(readFileSync(CONFIG, "utf8")) : {};
  const config = { ...DEFAULTS, ...saved, printer: { ...DEFAULTS.printer, ...saved.printer } };
  if (!config.key) config.key = randomBytes(18).toString("base64url");
  writeFileSync(CONFIG, `${JSON.stringify(config, null, 2)}\n`);
  return config;
}

const config = loadConfig();

if (process.argv.includes("--key")) {
  console.log(config.key);
  process.exit(0);
}

const log = (...args) => console.log(new Date().toISOString(), ...args);
// TODO_PRINTER_DRYRUN=dir writes each job's bytes to dir instead of printing.
const dryRun = process.env.TODO_PRINTER_DRYRUN;
const printer = dryRun
  ? {
      state: "dry run",
      async print(bytes, onSent) {
        mkdirSync(dryRun, { recursive: true });
        writeFileSync(join(dryRun, `job-${Date.now()}.bin`), bytes);
        onSent?.();
        await new Promise((r) => setTimeout(r, 3000)); // stands in for the ack wait
      },
      async disconnect() {},
    }
  : new Printer(config.printer, log);

// ------------------------------------------------------------------- queue

let queue = existsSync(QUEUE) ? JSON.parse(readFileSync(QUEUE, "utf8")) : [];
const saveQueue = () => {
  writeFileSync(`${QUEUE}.tmp`, JSON.stringify(queue));
  renameSync(`${QUEUE}.tmp`, QUEUE);
};

const waiters = new Map(); // job id -> resolve(status)
let working = false;
let retryTimer = null;

async function work() {
  if (working) return;
  working = true;
  clearTimeout(retryTimer);
  try {
    while (queue.length) {
      const job = queue[0];
      try {
        // The phone hears "printed" as soon as the ticket is on the printer;
        // the printer's own finished signal, if any, only paces the queue.
        await printer.print(buildJob({ ...job, bits: Buffer.from(job.bits, "base64") }, config.printer), () => {
          log(`Printed "${job.title}"`);
          queue.shift();
          saveQueue();
          waiters.get(job.id)?.("printed");
        });
      } catch (err) {
        log(`Could not print, will retry in 30s: ${err.message}`);
        await printer.disconnect();
        for (const resolve of waiters.values()) resolve("queued");
        retryTimer = setTimeout(work, 30_000);
        break;
      }
    }
  } finally {
    working = false;
  }
}

// ------------------------------------------------------------------- http

const MAX_BODY = 512 * 1024;

function send(res, status, body, origin) {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    ...(origin ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {}),
  });
  res.end(JSON.stringify(body));
}

function authorised(req) {
  const given = Buffer.from((req.headers.authorization ?? "").replace(/^Bearer\s+/i, ""));
  const want = Buffer.from(config.key);
  return given.length === want.length && timingSafeEqual(given, want);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error("too large"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function validate(b) {
  const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
  if (typeof b.title !== "string" || !b.title.trim()) return "title is required";
  if (!int(b.width, 8, config.printer.widthDots)) return "bad width";
  if (!int(b.height, 8, 2000)) return "bad height";
  if (b.topMargin !== undefined && !int(b.topMargin, 0, b.height)) return "bad topMargin";
  if (typeof b.bits !== "string") return "bits missing";
  if (Buffer.from(b.bits, "base64").length !== Math.ceil(b.width / 8) * b.height) return "bits do not match size";
  return null;
}

const server = createServer(async (req, res) => {
  const origin = config.origins.includes(req.headers.origin) ? req.headers.origin : null;
  const url = new URL(req.url, "http://localhost");

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      ...(origin ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {}),
      "Access-Control-Allow-Methods": "GET, POST",
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Access-Control-Max-Age": "86400",
    });
    return res.end();
  }

  if (req.method === "GET" && url.pathname === "/health") {
    return send(res, 200, { ok: true, printer: printer.state, queued: queue.length }, origin);
  }

  if (req.method === "POST" && url.pathname === "/print") {
    if (!authorised(req)) return send(res, 401, { error: "Wrong printer key" }, origin);
    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      return send(res, 400, { error: "Bad request" }, origin);
    }
    const problem = validate(body);
    if (problem) return send(res, 400, { error: problem }, origin);

    const job = {
      id: randomBytes(6).toString("hex"),
      title: body.title.trim().slice(0, 200),
      description: String(body.description ?? "").slice(0, 500),
      createdAt: new Date().toISOString(),
      width: body.width,
      height: body.height,
      topMargin: body.topMargin,
      bits: body.bits,
    };
    queue.push(job);
    saveQueue();
    log(`Received "${job.title}"`);

    // Answer as soon as it prints, or after 30 s say it is queued.
    const status = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve("queued"), 30_000);
      waiters.set(job.id, (s) => {
        clearTimeout(timer);
        resolve(s);
      });
      work();
    });
    waiters.delete(job.id);
    return send(res, status === "printed" ? 200 : 202, { ok: true, id: job.id, status, queued: queue.length }, origin);
  }

  send(res, 404, { error: "Not found" }, origin);
});

server.listen(config.port, "127.0.0.1", () => {
  log(`Todo Printer listening on http://127.0.0.1:${config.port}`);
  log(`Settings: ${CONFIG}`);
  if (queue.length) {
    log(`${queue.length} todo(s) waiting from before; printing now`);
    work();
  }
});

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, async () => {
    await printer.disconnect();
    process.exit(0);
  });
}
