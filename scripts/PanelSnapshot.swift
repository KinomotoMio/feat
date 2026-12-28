import AppKit
import SwiftUI

// Host the production panel offscreen. Never connect to the user's CLI.
@main enum PanelSnapshot {
    @MainActor static func main() throws {
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        app.appearance = NSAppearance(named: .aqua)
        let client = MusicClient()
        client.show(true)
        while let line = readLine() {
            try client.receive(Data(line.utf8))
        }
        guard client.connected, client.meters.latest != nil else {
            throw CocoaError(.coderReadCorrupt)
        }
        let host = NSHostingView(rootView: Panel(client: client)
            .background(Color(nsColor: .windowBackgroundColor)))
        let window = NSWindow(contentRect: NSRect(origin: .zero, size: host.fittingSize),
                              styleMask: .borderless, backing: .buffered, defer: false)
        window.contentView = host
        host.frame = NSRect(origin: .zero, size: host.fittingSize)
        host.layoutSubtreeIfNeeded()
        RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.2))
        guard let bitmap = host.bitmapImageRepForCachingDisplay(in: host.bounds) else {
            throw CocoaError(.fileWriteUnknown)
        }
        host.cacheDisplay(in: host.bounds, to: bitmap)
        guard bitmap.pixelsWide == 716,
              let png = bitmap.representation(using: .png, properties: [:]) else {
            throw CocoaError(.fileWriteUnknown, userInfo: [NSLocalizedDescriptionKey: "Expected a 2x panel rendering"])
        }
        try png.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
    }
}
