# todo

A phone page with two fields. Type a todo, tap **Add & print**, and a 2.5-inch
ticket comes out of the thermal printer on the desk: a checkbox, the title, the
description, and dotted lines for notes.

![A printed ticket](sample-ticket.png)

```
iPhone (todo.mgriffioen.com, GitHub Pages)
   │  HTTPS, with a key
   ▼
Cloudflare Tunnel (todo-print.mgriffioen.com)
   │
   ▼
Mac mini: Todo Printer.app (127.0.0.1:8787) ── Bluetooth LE ──▶ printer
```

iPhones cannot talk Bluetooth from a web page, so the page draws the ticket
and sends it to the Mac mini, which prints it. A todo sent while the printer
is off is kept on the Mac and prints when the printer comes back.

```
docs/              the web page, published by GitHub Pages
  index.html         form and styles
  app.js             sends the ticket to the Mac
  ticket.js          draws the 2.5-inch ticket
  icons/             home-screen icon (generated)
bridge/            the Mac side
  server.mjs         receives tickets, keeps the queue
  printer.mjs        finds the printer, sends bytes
  escpos.mjs         ESC/POS raster, tear-bar handling
  launcher.swift     the menu bar app that runs server.mjs
  make-app.sh        builds ~/Applications/Todo Printer.app
scripts/make-icons.mjs
```

## 1. The Mac mini

Needs Node 20 or newer (`brew install node`).

```bash
cd bridge
npm install
npm run app
```

This builds **Todo Printer.app** in the Applications folder inside your home
folder (`~/Applications`) and needs Xcode's command line tools. Open it: macOS
asks whether Todo Printer may use Bluetooth. Allow it. It has no window or
Dock icon, just a checkbox in the menu bar with Open Log, Restart Printer
Service and Quit.

To start it at login: System Settings → General → Login Items → **+** →
Todo Printer.

Get the key the phone needs:

```bash
cd bridge && npm run key
```

Settings live in `~/Library/Application Support/Todo Printer/config.json`;
the log is `~/Library/Logs/Todo Printer.log`. After changing a setting,
choose Restart Printer Service from the menu bar icon. After changing the
code, run `npm run app` again; it quits the running copy first.

| Setting | Default | Meaning |
|---|---|---|
| `printer.variant` | `luck` | The vendor command set. If nothing prints and the log says "Printed", try `aiyin`, then `plain`. |
| `printer.density` | `3` | 1–5. Higher is darker. |
| `printer.tearGapMm` | `7` | Distance from the printhead to the tear bar. See below. |
| `printer.id` | `null` | Pin one printer by its id (the log shows it on connect). Otherwise the first D20 / DP- / LuckP / MPT printer found is used. |
| `printer.names` | | Name prefixes that count as the printer. |

The Mac lets go of the printer 20 seconds after each print, so the
SpellMaster tablet can still connect to it.

### Getting exactly 2.5 inches

Each todo moves the paper exactly 2.5 inches. Because the tear bar sits a few
millimetres past the printhead, the Mac trims that much blank paper from the
top of the ticket and feeds it after, so each ticket tears off whole.

Print two todos in a row and tear each one off. If the top of the checkbox is
cut off or the gap above it looks short, `tearGapMm` is too small; if the
ticket comes out longer than 2.5 inches, it is too large. Measure the distance
from the tear edge to the bottom of the last thing printed, add 1, and use
that.

## 2. The tunnel (todo-print.mgriffioen.com)

The tunnel gives the phone a fixed HTTPS address for the Mac, at home or not,
without opening any ports.

```bash
brew install cloudflared
cloudflared tunnel login                 # pick mgriffioen.com
cloudflared tunnel create todo-print
cloudflared tunnel route dns todo-print todo-print.mgriffioen.com
```

Create `~/.cloudflared/config.yml`, using the id that `tunnel create` printed:

```yaml
tunnel: todo-print
credentials-file: /Users/<you>/.cloudflared/<TUNNEL-ID>.json
ingress:
  - hostname: todo-print.mgriffioen.com
    service: http://127.0.0.1:8787
  - service: http_status:404
```

Then run it at login:

```bash
cloudflared service install
P=~/Library/LaunchAgents/com.cloudflare.cloudflared.plist
plutil -insert ProgramArguments.1 -string tunnel "$P"
plutil -insert ProgramArguments.2 -string run "$P"
launchctl bootout gui/$(id -u) "$P"; launchctl bootstrap gui/$(id -u) "$P"
```

`service install` writes a launch agent that runs plain `cloudflared` with no
arguments, which exits straight away ("use `cloudflared tunnel run`"); the
`plutil` lines add `tunnel run` so it reads `config.yml` and stays up.

Check it: https://todo-print.mgriffioen.com/health should show
`{"ok":true,...}`.

## 3. The page (todo.mgriffioen.com)

1. Push this folder to a GitHub repository (a public one, for free Pages).
2. Repository → Settings → Pages → *Deploy from a branch*, `main`, folder
   `/docs`. The custom domain is already set by `docs/CNAME`.
3. In Cloudflare DNS for mgriffioen.com add a **CNAME** `todo` →
   `mgriffioen.github.io`, **DNS only** (grey cloud), so GitHub can issue the
   certificate.
4. Once GitHub shows the certificate is ready, tick **Enforce HTTPS**.

## 4. The phone

1. Open https://todo.mgriffioen.com in Safari → Share → **Add to Home Screen**.
   It is called *todo* and has the checkbox icon.
2. Open it from the home screen and paste the key. The home-screen app keeps
   its own storage, separate from Safari, so the key is entered there.

The footer shows whether the Mac is reachable.

## Writing on the tickets

Thermal paper turns black with heat and dislikes solvents:

- **Ballpoint pen** is the best choice: it writes cleanly and does not smear.
- **Pencil** works, but faintly, on the slick coating.
- **Gel and rollerball** pens smear before they dry.
- **Avoid erasable pens** (Pilot FriXion): their eraser works by friction
  heat, which turns thermal paper black.
- **Avoid alcohol markers and highlighters**: the solvent can darken or fade
  the print.

Thermal print fades over months, especially in sunlight. That's fine for a
todo, not for anything you want to keep.

## Icons

```bash
node scripts/make-icons.mjs
```

regenerates `docs/icons/` from the shapes in that script.
