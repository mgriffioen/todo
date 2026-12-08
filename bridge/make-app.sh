#!/bin/sh
# Builds "Todo Printer.app" in ~/Applications.
#
# macOS only lets a program use Bluetooth when the app that started it has
# been allowed to, and a bare `node` has no way to ask. Wrapping the bridge
# in a small app gives it a name and an entry under Privacy & Security →
# Bluetooth, and lets it start at login.
set -eu

HERE="$(cd "$(dirname "$0")" && pwd)"
NODE="$(command -v node)"
APP="$HOME/Applications/Todo Printer.app"
LOG="$HOME/Library/Logs/Todo Printer.log"

# Quit a running copy first, or the old one keeps the port.
osascript -e 'quit app "Todo Printer"' >/dev/null 2>&1 || true
pkill -f "Todo Printer.app/Contents/MacOS/todo-printer" 2>/dev/null || true
PIDS="$(lsof -ti tcp:8787 -sTCP:LISTEN 2>/dev/null || true)"
[ -z "$PIDS" ] || kill $PIDS
sleep 1

[ -d "$HERE/node_modules/@stoprocent/noble" ] || (cd "$HERE" && npm install)

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"

cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Todo Printer</string>
  <key>CFBundleDisplayName</key><string>Todo Printer</string>
  <key>CFBundleIdentifier</key><string>com.mgriffioen.todo-printer</string>
  <key>CFBundleExecutable</key><string>todo-printer</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>LSUIElement</key><true/>
  <key>NSBluetoothAlwaysUsageDescription</key>
  <string>Todo Printer sends your todos to the Bluetooth thermal printer.</string>
</dict>
</plist>
PLIST

# The bridge's code goes inside the app, so it does not need permission to
# read the Documents folder. Re-run this script after changing the code.
mkdir -p "$APP/Contents/Resources/bridge"
cp -R "$HERE/server.mjs" "$HERE/printer.mjs" "$HERE/escpos.mjs" "$HERE/package.json" "$HERE/node_modules" \
  "$APP/Contents/Resources/bridge/"

# The app itself: a small menu bar program that runs the bridge with Node.
echo "$NODE" > "$APP/Contents/Resources/node-path"
xcrun swiftc -O -o "$APP/Contents/MacOS/todo-printer" "$HERE/launcher.swift" \
  -framework AppKit -framework CoreBluetooth

# App icon from the web app's icon.
ICONSET="$(mktemp -d)/AppIcon.iconset"
mkdir -p "$ICONSET"
SRC="$HERE/../docs/icons/icon-512.png"
for s in 16 32 128 256; do
  sips -z $s $s "$SRC" --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
  sips -z $((s * 2)) $((s * 2)) "$SRC" --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
done
cp "$SRC" "$ICONSET/icon_512x512.png"
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/AppIcon.icns"

codesign --force --deep --sign - "$APP" >/dev/null 2>&1 || true

echo "Built $APP"
echo "Log: $LOG"
