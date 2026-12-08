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

cat > "$APP/Contents/MacOS/todo-printer" <<SCRIPT
#!/bin/sh
# Runs the bridge, restarting it if it ever exits.
cd "\$(dirname "\$0")/../Resources/bridge"
while true; do
  "$NODE" server.mjs >> "$LOG" 2>&1
  echo "\$(date) bridge exited (\$?), restarting in 5s" >> "$LOG"
  sleep 5
done
SCRIPT
chmod +x "$APP/Contents/MacOS/todo-printer"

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
