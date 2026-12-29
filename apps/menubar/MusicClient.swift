import AppKit
import Foundation

func tr(_ en: String, _ zh: String) -> String {
    Locale.preferredLanguages.first?.hasPrefix("zh") == true ? zh : en
}

enum Style: String, Codable, CaseIterable {
    case lofi, orchestra, bebop
    var name: String {
        switch self {
        case .lofi: return "Lo-fi"
        case .orchestra: return tr("Orchestra", "乐团")
        case .bebop: return "Bebop"
        }
    }
}

struct Job: Decodable {
    let kind: String
    let name: String
    let agent: String?
    let startedAt: Int64
    let calls, pending, retry: Int

    var detail: String {
        let kindLabel = kind == "group" ? tr("Group", "小组") : tr("Space", "协作空间")
        let who = ["claude": "Claude Code", "codex": "Codex", "agy": "Antigravity"][agent ?? ""] ?? agent ?? kindLabel
        if pending > 0 { return who + " · " + tr("\(pending) awaiting reply", "\(pending) 条待答复") }
        if retry > 0 { return who + " · " + tr("Retry \(retry)", "重试 \(retry)") }
        if calls == 1 { return who + " · " + tr("1 call", "1 次调用") }
        return calls > 0 ? who + " · " + tr("\(calls) calls", "\(calls) 次调用") : who
    }
}

struct State: Decodable {
    let style: Style
    let volume: Int
    let mode, status: String
    let active, agents, pending: Int
    let jobs: [Job]
    let error: String?

    static let idle = State(style: .lofi, volume: 24, mode: "off", status: "stopped",
                            active: 0, agents: 0, pending: 0, jobs: [], error: nil)
    var playing: Bool { status == "playing" || status == "starting" }
    var title: String {
        switch status {
        case "starting": return tr("Starting", "准备播放")
        case "playing" where mode == "follow" && active == 0: return tr("Backing", "伴奏中")
        case "playing": return tr("Playing", "播放中")
        case "waiting": return tr("Waiting for work", "等待协作")
        case "paused": return tr("Paused", "已暂停")
        case "error": return tr("Audio unavailable", "音频不可用")
        default: return tr("Stopped", "已停止")
        }
    }
}

struct Frame: Decodable {
    let bands: [Int]
    let positionMs: Int
    let beat: Double
    let bpm: Int
}

struct Message: Decodable {
    struct Failure: Decodable { let message: String }
    let v: Int
    let event: String?
    let id: Int?
    let state: State?
    let error: Failure?
}

@MainActor
final class Meters: ObservableObject {
    @Published var latest: Frame?
}

// This client only decodes feat music session. No runner, socket discovery,
// playback engine, credential, config file or thread storage belongs here.
@MainActor
final class MusicClient: ObservableObject {
    @Published private(set) var state = State.idle
    @Published private(set) var connected = false
    @Published private(set) var fault: String?
    let meters = Meters()
    var changed: (() -> Void)?
    private var child: Process?
    private var sender: FileHandle?
    private var request = 0
    private var visible = false
    private var quitting = false
    private var reconnect: Task<Void, Never>?
    private var volumeUpdate: Task<Void, Never>?
    private var volumeRequest = 0
    @Published private(set) var slider: Double = 24
    private var remembered = 24

    func start() {
        guard child == nil, !quitting else { return }
        let app = Bundle.main
        guard let node = app.object(forInfoDictionaryKey: "FeatNode") as? String,
              let cli = app.object(forInfoDictionaryKey: "FeatCLI") as? String,
              FileManager.default.isExecutableFile(atPath: node),
              FileManager.default.fileExists(atPath: cli) else {
            fault = tr("Rebuild the menu app from your feat checkout.", "请在 feat 仓库重新构建菜单栏应用。")
            return
        }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: node)
        process.arguments = [cli, "music", "session"]
        let input = Pipe(), output = Pipe()
        process.standardInput = input
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        do {
            try process.run()
            child = process
            sender = input.fileHandleForWriting
            Task { [weak self] in
                do {
                    for try await line in output.fileHandleForReading.bytes.lines {
                        guard let self, self.child === process else { return }
                        try self.receive(Data(line.utf8))
                    }
                } catch {
                    if process.isRunning { process.terminate() }
                }
                self?.lost(process)
            }
        } catch {
            fault = tr("Could not start the feat CLI.", "无法启动 feat CLI。")
        }
    }

    func receive(_ data: Data) throws {
        let msg = try JSONDecoder().decode(Message.self, from: data)
        guard msg.v == 1 else { throw CocoaError(.coderReadCorrupt) }
        if msg.event == "meter" {
            if visible { meters.latest = try JSONDecoder().decode(Frame.self, from: data) }
            return
        }
        if let error = msg.error { fault = error.message; changed?(); return }
        guard let next = msg.state else { return }
        fault = next.error
        let first = !connected
        connected = true
        if !next.playing || next.style != state.style { meters.latest = nil }
        state = next
        if volumeRequest == 0 || (msg.id ?? -1) >= volumeRequest {
            volumeRequest = 0
            if volumeUpdate == nil { slider = Double(next.volume) }
            if next.volume > 0 { remembered = next.volume }
        }
        changed?()
        if first { subscribe() }
    }

    private func lost(_ process: Process) {
        guard child === process, !quitting else { return }
        child = nil
        sender = nil
        connected = false
        volumeRequest = 0
        meters.latest = nil
        state = .idle
        fault = tr("Disconnected. Reconnecting…", "连接已断开，正在重连…")
        changed?()
        reconnect = Task { [weak self] in
            try? await Task.sleep(for: .seconds(3))
            if !Task.isCancelled { self?.start() }
        }
    }

    func shutdown() {
        quitting = true
        reconnect?.cancel()
        volumeUpdate?.cancel()
        try? sender?.close()
        sender = nil
    }

    func show(_ open: Bool) {
        visible = open
        if !open { meters.latest = nil }
        subscribe()
    }

    private func subscribe() {
        let motion = !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        send("subscribe", options: ["meters": visible && motion])
    }

    func send(_ op: String, options: [String: Any] = [:]) {
        guard connected, let sender else { return }
        request += 1
        var message = options
        message["op"] = op
        message["id"] = request
        message["v"] = 1
        do {
            var data = try JSONSerialization.data(withJSONObject: message)
            data.append(10)
            try sender.write(contentsOf: data)
        } catch {
            if let child, child.isRunning { child.terminate() }
        }
    }

    func volume(_ level: Double) {
        slider = level.rounded()
        guard volumeUpdate == nil else { return }
        volumeUpdate = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(32))
            guard let self, !Task.isCancelled else { return }
            self.volumeUpdate = nil
            self.send("set", options: ["volume": Int(self.slider)])
            self.volumeRequest = self.request
        }
    }

    func mute() { volume(slider > 0 ? 0 : Double(remembered)) }
}
