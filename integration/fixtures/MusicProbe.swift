import Foundation

@main
struct MusicProbe {
    @MainActor static func main() async throws {
        let client = MusicClient()
        @MainActor func wait(_ label: String, for match: @MainActor () -> Bool) async throws {
            let end = Date().addingTimeInterval(6)
            while !match() {
                if Date() >= end {
                    throw NSError(domain: "feat.menu", code: 1, userInfo: [
                        NSLocalizedDescriptionKey: "Timed out waiting for \(label) with \(client.state.status), \(client.fault ?? "no fault")"
                    ])
                }
                try await Task.sleep(for: .milliseconds(25))
            }
        }

        client.start()
        defer { client.shutdown() }
        try await wait("a job") {
            client.connected && client.state.jobs.first?.name == "review" && client.state.agents == 1
        }
        client.show(true)
        // Exercise meter decoding independently of the host's Reduce Motion setting.
        client.send("subscribe", options: ["meters": true])
        client.send("follow", options: ["style": "lofi", "volume": 0])
        try await wait("playback") {
            client.state.status == "playing" && client.state.mode == "follow" &&
                client.meters.latest?.bands.count == 16 && client.meters.latest?.bpm == 78
        }
        client.send("pause")
        try await wait("pause") { client.state.status == "paused" && client.meters.latest == nil }
        client.send("set", options: ["volume": 120])
        try await wait("a validation error") { client.fault != nil && client.connected && client.slider == 0 }
        client.send("set", options: ["style": "bebop"])
        try await wait("style change") { client.state.style == .bebop && client.fault == nil }
        client.send("resume")
        try await wait("resume") { client.meters.latest?.bpm == 192 && client.state.playing }
        client.show(false)
        client.send("stop")
        try await wait("stop") { client.state.mode == "off" && client.meters.latest == nil }
    }
}
