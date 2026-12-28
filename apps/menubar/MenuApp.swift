import AppKit
import SwiftUI

@MainActor
final class MenuDelegate: NSObject, NSApplicationDelegate, NSPopoverDelegate {
    private let client = MusicClient()
    private let panel = NSPopover()
    private var item: NSStatusItem!
    private let icon: NSImage = {
        let image = NSImage(size: NSSize(width: 20, height: 18), flipped: false) { _ in
            NSColor.black.setFill()
            for (i, h) in [6.0, 15, 10, 13, 5].enumerated() {
                let rect = NSRect(x: 1 + 4 * Double(i), y: 9 - h/2, width: 2.3, height: h)
                NSBezierPath(roundedRect: rect, xRadius: 1.1, yRadius: 1.1).fill()
            }
            return true
        }
        image.isTemplate = true
        return image
    }()

    func applicationDidFinishLaunching(_ notification: Notification) {
        item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        item.button?.image = icon
        item.button?.imagePosition = .imageLeading
        item.button?.target = self
        item.button?.action = #selector(toggle)
        item.button?.setAccessibilityLabel(tr("feat collaboration and music", "feat 协作与音乐"))
        panel.behavior = .transient
        let content = NSHostingController(rootView: Panel(client: client))
        content.sizingOptions = [.preferredContentSize, .intrinsicContentSize]
        panel.contentViewController = content
        panel.delegate = self
        client.changed = { [weak self] in self?.refresh() }
        NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(motionChanged),
            name: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil)
        refresh()
        client.start()
    }

    func refresh() {
        let state = client.state
        let count = state.pending > 0 ? " !\(state.pending)" : state.active > 0 ? " \(state.active)" : ""
        item.button?.title = count
        item.button?.toolTip = "feat · \(state.title) · \(state.active) " + tr("active", "项协作")
        // SwiftUI invalidates intrinsic size on the next main-loop turn.
        if panel.isShown { DispatchQueue.main.async { [weak self] in self?.fitPanel() } }
    }

    private func fitPanel() {
        guard let view = panel.contentViewController?.view else { return }
        view.layoutSubtreeIfNeeded()
        let size = view.fittingSize
        if panel.contentSize != size { panel.contentSize = size }
    }

    @objc func toggle() {
        if panel.isShown { panel.performClose(nil); return }
        guard let button = item.button else { return }
        fitPanel()
        panel.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
        panel.contentViewController?.view.window?.makeKey()
    }
    @objc func motionChanged() { client.show(panel.isShown) }
    func popoverDidShow(_ notification: Notification) { client.show(true) }
    func popoverDidClose(_ notification: Notification) { client.show(false) }
    func applicationWillTerminate(_ notification: Notification) { client.shutdown() }
}

@main
enum MenuApp {
    @MainActor
    static func main() {
        signal(SIGPIPE, SIG_IGN)
        let app = NSApplication.shared
        let delegate = MenuDelegate()
        app.setActivationPolicy(.accessory)
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    }
}
