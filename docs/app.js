import { drawTicket, packBits, TOP } from "./ticket.js";

// The Mac mini's print bridge, reached through a Cloudflare Tunnel. A
// different address can be stored under "bridge" in localStorage for testing.
const BRIDGE = localStorage.getItem("bridge") || "https://todo-print.mgriffioen.com";

const $ = (id) => document.getElementById(id);
const todo = $("todo");
const setup = $("setup");
const status = $("status");

function say(text, kind = "") {
  status.textContent = text;
  status.className = `status ${kind}`;
}

function key() {
  return localStorage.getItem("key") || "";
}

function showSetup(show) {
  setup.hidden = !show;
  todo.hidden = show;
  if (show) $("key").value = key();
}

// ---------------------------------------------------------------- printing

todo.addEventListener("submit", async (event) => {
  event.preventDefault();
  const title = $("title").value.trim();
  const description = $("description").value.trim();
  if (!title) return;
  if (!key()) return showSetup(true);

  const canvas = drawTicket({ title, description });
  const button = $("submit");
  button.disabled = true;
  say("Sending…");

  try {
    const res = await fetch(`${BRIDGE}/print`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key()}` },
      body: JSON.stringify({
        title,
        description,
        width: canvas.width,
        height: canvas.height,
        topMargin: TOP,
        bits: packBits(canvas),
      }),
      signal: AbortSignal.timeout(45_000),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) {
      say("The printer key is wrong.", "bad");
      showSetup(true);
      return;
    }
    if (!res.ok) throw new Error(body.error || `Bridge answered ${res.status}`);

    todo.reset();
    updateCount();
    if (body.status === "printed") say(`Printed “${title}”`, "ok");
    else say("Saved. It will print when the printer is on.", "ok");
    checkHealth();
  } catch (err) {
    // Fields are left filled so nothing typed is lost.
    say(err.name === "TimeoutError" || err.name === "TypeError"
      ? "Can't reach the Mac. Is the Todo Printer app running?"
      : err.message, "bad");
  } finally {
    button.disabled = false;
  }
});

// Return in the title moves on to the description rather than submitting.
$("title").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    $("description").focus();
  }
});

const updateCount = () => {
  const n = $("description").value.length;
  $("count").textContent = n > 120 ? `${n}/200` : "";
};
$("description").addEventListener("input", updateCount);

// ------------------------------------------------------------------- setup

setup.addEventListener("submit", (event) => {
  event.preventDefault();
  localStorage.setItem("key", $("key").value.trim());
  showSetup(false);
  say("");
  checkHealth();
});

$("change-key").addEventListener("click", (e) => {
  e.preventDefault();
  showSetup(setup.hidden);
});

// A link of the form https://todo.mgriffioen.com/#key=… stores the key and
// drops it from the address bar.
const fromHash = new URLSearchParams(location.hash.slice(1)).get("key");
if (fromHash) {
  localStorage.setItem("key", fromHash);
  history.replaceState(null, "", location.pathname);
}

// ------------------------------------------------------------------ health

async function checkHealth() {
  const dot = $("dot");
  const text = $("health");
  try {
    const res = await fetch(`${BRIDGE}/health`, { signal: AbortSignal.timeout(8000) });
    const h = await res.json();
    dot.className = "dot ok";
    text.textContent = h.queued
      ? `Mac online · ${h.queued} waiting to print`
      : h.printer === "connected" ? "Printer connected" : "Mac online";
  } catch {
    dot.className = "dot bad";
    text.textContent = "Mac offline";
  }
}

showSetup(!key());
checkHealth();
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") checkHealth();
});
