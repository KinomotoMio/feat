import AppKit
import SwiftUI

struct Panel: View {
    @ObservedObject var client: MusicClient
    private var state: State { client.state }
    private var following: Bool { state.mode == "follow" }
    private var playAction: String {
        if state.playing { return "pause" }
        return state.status == "paused" || state.status == "error" ? "resume" : "play"
    }

    private var statusColor: Color {
        if client.fault != nil { return .red }
        if state.pending > 0 { return .orange }
        return state.active > 0 || state.playing ? .green : .secondary
    }

    private var header: some View {
        HStack(spacing: 8) {
            Text("feat.").font(.system(size: 26, weight: .black, design: .rounded).italic())
                .tracking(-1.6).padding(.trailing, 3)
            Circle().fill(statusColor).frame(width: 7, height: 7)
            Text(client.connected ? state.title : tr("Connecting…", "连接中…"))
                .font(.system(size: 12, weight: .medium)).foregroundStyle(.secondary)
            Spacer()
            Menu {
                Button(tr("Stop music", "停止音乐")) { client.send("stop") }
                    .disabled(!client.connected || state.mode == "off")
                Divider()
                Button(tr("Quit feat menu", "退出 feat 菜单栏")) { NSApp.terminate(nil) }
                    .keyboardShortcut("q", modifiers: [.command])
            } label: {
                Image(systemName: "ellipsis.circle").font(.system(size: 17))
            }
            .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
            .accessibilityLabel(tr("Options", "选项"))
        }
    }

    private var transport: some View {
        HStack(spacing: 13) {
            let toggleName = state.playing ? tr("Pause", "暂停") :
                state.status == "waiting" ? tr("Play now", "立即播放") : tr("Play", "播放")
            Button { client.send(playAction) } label: {
                ZStack {
                    Circle().fill(.primary)
                    Image(systemName: state.playing ? "pause.fill" : "play.fill")
                        .font(.system(size: 15, weight: .bold))
                        .foregroundStyle(Color(nsColor: .windowBackgroundColor))
                        .offset(x: state.playing ? 0 : 1)
                }.frame(width: 38, height: 38)
            }
            .buttonStyle(.plain).help(toggleName).accessibilityLabel(toggleName)
            .keyboardShortcut(.space, modifiers: [])
            Button { client.send("stop") } label: {
                Image(systemName: "stop.fill").font(.system(size: 13)).frame(width: 20, height: 28)
            }
            .buttonStyle(.plain).help(tr("Stop and disarm", "停止并关闭跟随"))
            .accessibilityLabel(tr("Stop music", "停止音乐")).disabled(state.mode == "off")
            Divider().frame(height: 19)
            Button { client.mute() } label: {
                Image(systemName: client.slider == 0 ? "speaker.slash.fill" : client.slider < 40 ? "speaker.wave.1.fill" : "speaker.wave.2.fill")
                    .frame(width: 20, height: 24)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(client.slider == 0 ? tr("Unmute", "取消静音") : tr("Mute", "静音"))
            Slider(value: Binding(get: { client.slider }, set: { client.volume($0) }), in: 0...100)
                .controlSize(.small).tint(.primary).accessibilityLabel(tr("Music volume", "音乐音量"))
                .accessibilityValue("\(Int(client.slider))%")
            Text("\(Int(client.slider))%").font(.system(size: 11, design: .monospaced))
                .foregroundStyle(.secondary).frame(width: 31, alignment: .trailing)
        }
    }

    private var tasks: some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack {
                Text(tr("Collaboration", "协作")).font(.system(size: 13, weight: .semibold))
                if state.active > 0 {
                    Text("\(state.active)").monospacedDigit().font(.system(size: 12, weight: .bold))
                        .padding(.horizontal, 6).padding(.vertical, 1).background(.quaternary, in: Capsule())
                }
                Spacer()
                if state.pending > 0 {
                    Text(tr("\(state.pending) awaiting reply", "\(state.pending) 条待答复"))
                        .foregroundStyle(.orange).font(.system(size: 12, weight: .semibold))
                } else if state.agents > 0 {
                    Text(state.agents == 1 ? tr("1 agent", "1 个智能体") : tr("\(state.agents) agents", "\(state.agents) 个智能体"))
                        .foregroundStyle(.secondary).font(.system(size: 12))
                } else if state.active == 0 {
                    Text(tr("No active tasks", "暂无运行中的任务")).foregroundStyle(.secondary).font(.system(size: 12))
                }
            }
            if !state.jobs.isEmpty {
                TimelineView(.periodic(from: .now, by: 1)) { tick in
                    VStack(spacing: 8) {
                        ForEach(Array(state.jobs.prefix(4).enumerated()), id: \.offset) { _, job in
                            HStack(spacing: 10) {
                                let attention = job.retry > 0 || job.pending > 0
                                Image(systemName: attention ? "exclamationmark.bubble" :
                                        job.kind == "agent" ? "terminal" : job.kind == "space" ? "square.stack" : "person.2")
                                    .font(.system(size: 13, weight: .medium))
                                    .foregroundStyle(attention ? Color.orange : Color.primary)
                                    .frame(width: 30, height: 30).background(.quaternary, in: Circle())
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(job.name).font(.system(size: 13, weight: .medium))
                                        .lineLimit(1).truncationMode(.middle)
                                    Text(job.detail).font(.system(size: 11))
                                        .foregroundStyle(.secondary).lineLimit(1)
                                }
                                Spacer(minLength: 4)
                                let age = max(0, Int(tick.date.timeIntervalSince1970 - Double(job.startedAt) / 1000))
                                Text(String(format: "%d:%02d", age / 60, age % 60))
                                    .font(.system(size: 11, design: .monospaced)).foregroundStyle(.secondary)
                            }
                        }
                        if state.active > 4 {
                            Text(tr("+ \(state.active - 4) more", "还有 \(state.active - 4) 项"))
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
            }
        }
    }

    var body: some View {
        VStack(spacing: 12) {
            header
            Sleeve(meters: client.meters, style: state.style)
            VStack(spacing: 12) {
                Picker(tr("Music style", "音乐风格"), selection: Binding(
                    get: { state.style }, set: { client.send("set", options: ["style": $0.rawValue]) })) {
                    ForEach(Style.allCases, id: \.self) { Text($0.name).tag($0) }
                }.labelsHidden().pickerStyle(.segmented)
                transport
                Divider()
                Toggle(isOn: Binding(get: { following }, set: { client.send($0 ? "follow" : "stop") })) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(tr("Follow collaboration", "跟随协作")).font(.system(size: 13, weight: .semibold))
                        Text(tr("Play while tasks run, fade out when they finish.", "任务开始时播放，全部结束后淡出。"))
                            .font(.system(size: 11.5)).foregroundStyle(.secondary)
                    }.frame(maxWidth: .infinity, alignment: .leading)
                }.toggleStyle(.switch).controlSize(.small)
            }.disabled(!client.connected)
            if let error = client.fault {
                Text(error).font(.callout).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading).lineLimit(3)
            }
            Divider()
            tasks
        }.padding(.horizontal, 17).padding(.top, 10).padding(.bottom, 16)
        .frame(width: 358).fixedSize(horizontal: false, vertical: true)
    }
}
