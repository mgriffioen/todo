// Finds the printer over Bluetooth LE, sends a job, and lets go again.
//
// The connection is dropped after a short idle spell, because these
// printers accept one connection at a time and the SpellMaster tablet may
// want it too.

import { isJobAck } from "./escpos.mjs";

const SERVICE = "ff00";
const WRITE = "ff02";
const NOTIFY = ["ff02", "ff01"];

const CHUNK = 128; // bytes per BLE write
const CHUNK_DELAY_MS = 12;
const SCAN_MS = 12_000;
const IDLE_MS = 20_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (uuid) => uuid.toLowerCase().replace(/^0000([0-9a-f]{4})-0000-1000-8000-00805f9b34fb$/, "$1");

export class Printer {
  constructor(settings, log = console.log) {
    this.settings = settings;
    this.log = log;
    this.peripheral = null;
    this.tx = null;
    this.rx = null;
    this.acked = false;
    this.idleTimer = null;
  }

  get state() {
    return this.tx ? "connected" : "idle";
  }

  matches(p) {
    const { id, names } = this.settings;
    if (id) return p.id === id || p.address === id;
    const name = p.advertisement?.localName ?? "";
    const services = (p.advertisement?.serviceUuids ?? []).map(short);
    return names.some((prefix) => name.startsWith(prefix)) || services.includes(SERVICE);
  }

  async find() {
    // Loaded on first use: just loading it starts CoreBluetooth, which needs
    // the Bluetooth permission.
    const noble = (await import("@stoprocent/noble")).default;
    await noble.waitForPoweredOnAsync(10_000);
    return new Promise((resolve) => {
      const done = async (p) => {
        clearTimeout(timer);
        noble.removeListener("discover", onDiscover);
        await noble.stopScanningAsync().catch(() => {});
        resolve(p);
      };
      const onDiscover = (p) => {
        if (this.matches(p)) done(p);
      };
      const timer = setTimeout(() => done(null), SCAN_MS);
      noble.on("discover", onDiscover);
      noble.startScanningAsync([], false).catch(() => done(null));
    });
  }

  async connect() {
    if (this.tx) return;
    const p = this.peripheral ?? (await this.find());
    if (!p) throw new Error("Printer not found. Is it switched on?");

    await p.connectAsync();
    p.once("disconnect", () => {
      if (this.peripheral === p) {
        this.tx = null;
        this.rx = null;
      }
    });
    const { characteristics } = await p.discoverSomeServicesAndCharacteristicsAsync([SERVICE], [...new Set([WRITE, ...NOTIFY])]);
    const byUuid = (u) => characteristics.find((c) => short(c.uuid) === u);
    const tx = byUuid(WRITE);
    if (!tx) {
      await p.disconnectAsync().catch(() => {});
      throw new Error(`${p.advertisement?.localName ?? p.id} has no ff02 write characteristic`);
    }

    for (const u of NOTIFY) {
      const c = byUuid(u);
      if (!c?.properties.includes("notify")) continue;
      c.on("data", (buf) => {
        if (isJobAck(buf)) this.acked = true;
      });
      await c.subscribeAsync();
      this.rx = c;
      break;
    }

    this.peripheral = p;
    this.tx = tx;
    this.log(`Connected to ${p.advertisement?.localName ?? "printer"} (${p.id})`);
  }

  async disconnect() {
    clearTimeout(this.idleTimer);
    const p = this.peripheral;
    this.tx = null;
    this.rx = null;
    if (p) await p.disconnectAsync().catch(() => {});
  }

  /**
   * Sends one job's bytes, calls `onSent` once they are all on the printer,
   * then waits for the printer to say it is done before the next job. The
   * D20 often never says so, which made that wait run to its full timeout.
   */
  async print(bytes, onSent) {
    clearTimeout(this.idleTimer);
    try {
      await this.connect();
    } catch (err) {
      // A cached peripheral can go stale (the printer was power-cycled);
      // forget it so the next attempt scans afresh.
      this.peripheral = null;
      throw err;
    }

    const tx = this.tx;
    const noResponse = tx.properties.includes("writeWithoutResponse");
    this.acked = false;
    for (let pos = 0; pos < bytes.length; pos += CHUNK) {
      await tx.writeAsync(bytes.subarray(pos, pos + CHUNK), noResponse);
      if (noResponse) await sleep(CHUNK_DELAY_MS);
    }
    onSent?.();

    if (this.rx) {
      const start = Date.now();
      while (!this.acked && Date.now() - start < 12_000) await sleep(100);
    } else {
      await sleep(1500);
    }

    this.idleTimer = setTimeout(() => {
      this.disconnect();
      this.log("Released the printer");
    }, IDLE_MS);
  }
}
