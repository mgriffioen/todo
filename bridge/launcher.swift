// Todo Printer's app shell: a menu bar item that runs the Node bridge.
//
// A real app (rather than a shell script in a bundle) checks in with macOS
// when opened, so Finder does not report it as "not responding", and it owns
// the Bluetooth permission that the bridge inherits as its child process.

import AppKit
import CoreBluetooth

final class AppDelegate: NSObject, NSApplicationDelegate, CBCentralManagerDelegate {
    private var statusItem: NSStatusItem!
    private var statusLine: NSMenuItem!
    private var bridge: Process?
    private var quitting = false
    private var central: CBCentralManager?

    private let resources = Bundle.main.resourceURL!
    private lazy var bridgeDir = resources.appendingPathComponent("bridge")
    private lazy var nodePath = (try? String(contentsOf: resources.appendingPathComponent("node-path"), encoding: .utf8))?
        .trimmingCharacters(in: .whitespacesAndNewlines) ?? "/opt/homebrew/bin/node"
    private let logURL = FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent("Library/Logs/Todo Printer.log")

    func applicationDidFinishLaunching(_ notification: Notification) {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        let image = NSImage(systemSymbolName: "checkmark.square", accessibilityDescription: "Todo Printer")
        image?.isTemplate = true
        statusItem.button?.image = image

        let menu = NSMenu()
        statusLine = NSMenuItem(title: "Starting…", action: nil, keyEquivalent: "")
        statusLine.isEnabled = false
        menu.addItem(statusLine)
        menu.addItem(.separator())
        menu.addItem(withTitle: "Open Log", action: #selector(openLog), keyEquivalent: "l").target = self
        menu.addItem(withTitle: "Restart Printer Service", action: #selector(restartBridge), keyEquivalent: "r").target = self
        menu.addItem(.separator())
        menu.addItem(withTitle: "Quit Todo Printer", action: #selector(quit), keyEquivalent: "q").target = self
        statusItem.menu = menu

        // Asking for Bluetooth here makes macOS show its permission prompt now,
        // rather than in the middle of the first print.
        central = CBCentralManager(delegate: self, queue: nil)
        startBridge()
    }

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        switch central.state {
        case .unauthorized:
            statusLine.title = "Bluetooth not allowed: see Privacy & Security"
        case .poweredOff:
            statusLine.title = "Bluetooth is off"
        default:
            if bridge?.isRunning == true { statusLine.title = "Running" }
        }
    }

    private func startBridge() {
        if !FileManager.default.fileExists(atPath: logURL.path) {
            FileManager.default.createFile(atPath: logURL.path, contents: nil)
        }
        guard let log = try? FileHandle(forWritingTo: logURL) else { return }
        log.seekToEndOfFile()

        let p = Process()
        p.executableURL = URL(fileURLWithPath: nodePath)
        p.arguments = ["server.mjs"]
        p.currentDirectoryURL = bridgeDir
        p.standardOutput = log
        p.standardError = log
        p.terminationHandler = { [weak self] proc in
            DispatchQueue.main.async {
                guard let self, !self.quitting, self.bridge === proc else { return }
                self.statusLine.title = "Stopped (exit \(proc.terminationStatus)), restarting…"
                DispatchQueue.main.asyncAfter(deadline: .now() + 5) { self.startBridge() }
            }
        }
        do {
            try p.run()
            bridge = p
            statusLine.title = "Running"
        } catch {
            statusLine.title = "Could not start Node at \(nodePath)"
        }
    }

    @objc private func restartBridge() {
        let old = bridge
        bridge = nil
        old?.terminate()
        old?.waitUntilExit()
        startBridge()
    }

    @objc private func openLog() {
        NSWorkspace.shared.open(logURL)
    }

    @objc private func quit() {
        NSApp.terminate(nil)
    }

    func applicationWillTerminate(_ notification: Notification) {
        quitting = true
        bridge?.terminate()
        bridge?.waitUntilExit()
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
