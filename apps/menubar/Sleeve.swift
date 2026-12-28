import SwiftUI

extension Color {
    init(rgb: Int) {
        self.init(.sRGB, red: Double((rgb >> 16) & 255) / 255,
                  green: Double((rgb >> 8) & 255) / 255, blue: Double(rgb & 255) / 255)
    }
}

extension Style {
    var paper: Color {
        switch self {
        case .lofi: return Color(rgb: 0xCCC5FF)
        case .orchestra: return Color(rgb: 0x143E45)
        case .bebop: return Color(rgb: 0xFFD04B)
        }
    }
    var ink: Color { self == .orchestra ? Color(rgb: 0xFFF1CA) : Color(rgb: 0x1E1A26) }
    var label: Color {
        switch self {
        case .lofi: return Color(rgb: 0xFF794C)
        case .orchestra: return Color(rgb: 0xF4B557)
        case .bebop: return Color(rgb: 0xF4482A)
        }
    }
    var side: String { self == .lofi ? "A" : self == .orchestra ? "B" : "C" }
}

struct Sleeve: View {
    @ObservedObject var meters: Meters
    let style: Style
    @Environment(\.accessibilityReduceMotion) private var reduced

    var body: some View {
        let frame = reduced ? nil : meters.latest
        let angle = Double(frame?.positionMs ?? 0) * 0.00349
        let pulse = frame.map { 1 - $0.beat.truncatingRemainder(dividingBy: 1) } ?? 0
        ZStack(alignment: .topLeading) {
            style.paper
            Canvas { g, size in
                let centre = CGPoint(x: size.width - 76, y: size.height / 2 + 5)
                var disk = g
                disk.translateBy(x: centre.x, y: centre.y)
                disk.rotate(by: .radians(angle))
                drawRecord(&disk, pulse: pulse)
                var fixed = g
                fixed.translateBy(x: centre.x, y: centre.y)
                // Highlights sit still while the paper label and grooves turn.
                for a in [0.43, 3.56] {
                    var shine = Path()
                    shine.addArc(center: .zero, radius: 93, startAngle: .radians(a), endAngle: .radians(a + 0.38), clockwise: false)
                    shine.addArc(center: .zero, radius: 34, startAngle: .radians(a + 0.34), endAngle: .radians(a + 0.08), clockwise: true)
                    shine.closeSubpath()
                    fixed.fill(shine, with: .color(.white.opacity(0.07)))
                }
                switch style {
                case .lofi: stars(&g, pulse: pulse)
                case .orchestra: strings(&g, pulse: pulse)
                case .bebop: horn(&g, pulse: pulse)
                }
            }
            .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 8) {
                    Text("SIDE " + style.side)
                    if let bpm = frame?.bpm {
                        Text("· \(bpm) BPM")
                    }
                }
                .font(.system(size: 10, weight: .bold, design: .monospaced))
                .tracking(0.5)
                Text(style.name)
                    .font(.system(size: style == .orchestra ? 32 : (style == .bebop ? 37 : 41), weight: .black, design: .rounded).italic())
                    .tracking(-1.8).lineLimit(1).minimumScaleFactor(0.78)
                    .frame(width: 121, height: 54, alignment: .leading)
                Spacer()
                HStack(alignment: .center, spacing: 3) {
                    ForEach(0..<16, id: \.self) { i in
                        let power = frame.flatMap { $0.bands.count == 16 ? $0.bands[i] : nil } ?? 0
                        Capsule().frame(width: 4, height: max(3, pow(Double(max(power, 0)) / 100, 1.8) * 39))
                    }
                }
                .frame(height: 39)
                .animation(reduced ? nil : .linear(duration: 0.073), value: frame?.bands)
                .accessibilityHidden(true)
            }
            .foregroundStyle(style.ink)
            .padding(.leading, 18).padding(.vertical, 16)
        }
        .frame(height: 142)
        .clipShape(RoundedRectangle(cornerRadius: 15, style: .continuous))
    }

    private func drawRecord(_ g: inout GraphicsContext, pulse: Double) {
        func circle(_ r: Double) -> Path {
            Path(ellipseIn: CGRect(x: -r, y: -r, width: 2*r, height: 2*r))
        }
        let black = Color(rgb: 0x17151C)
        g.fill(circle(95), with: .color(black))
        for r in stride(from: 38, through: 93, by: 3) {
            g.stroke(circle(Double(r)), with: .color(style.paper.opacity(r % 2 == 1 ? 0.12 : 0.21)), lineWidth: 0.66)
        }
        for i in 0..<10 {
            let a = Double(i) * 0.52
            var line = Path()
            line.addArc(center: .zero, radius: Double(43 + i * 5), startAngle: .radians(a), endAngle: .radians(a + 0.42), clockwise: false)
            g.stroke(line, with: .color(.white.opacity(0.38)), lineWidth: 0.7)
        }
        g.fill(circle(33), with: .color(style.label))
        g.stroke(circle(29), with: .color(black.opacity(0.53)), lineWidth: 0.6)
        var mark = Path()
        mark.addArc(center: .zero, radius: 26, startAngle: .degrees(197), endAngle: .degrees(334), clockwise: false)
        mark.addArc(center: .zero, radius: 14, startAngle: .degrees(328), endAngle: .degrees(193), clockwise: true)
        mark.closeSubpath()
        g.fill(mark, with: .color(Color(rgb: 0xFFF6E0)))
        for i in 0..<4 {
            let width = Double(26 - i*3)
            g.fill(Path(CGRect(x: -width/2, y: Double(12 + i*3), width: width, height: 1.2)), with: .color(black))
        }
        g.fill(circle(7 + 1.3*pulse), with: .color(black))
        g.fill(circle(2.4), with: .color(style.paper))
    }

    private func stars(_ g: inout GraphicsContext, pulse: Double) {
        for (x, y, r) in [(145.0, 40.0, 11.0), (121, 59, 5), (165, 17, 4)] {
            let s = r * (0.91 + pulse * 0.36)
            var p = Path()
            p.move(to: CGPoint(x: x - s, y: y))
            for point in [CGPoint(x: x, y: y - 1.4*s), CGPoint(x: x+s, y: y),
                          CGPoint(x: x, y: y+1.4*s), CGPoint(x: x-s, y: y)] {
                p.addQuadCurve(to: point, control: CGPoint(x: x, y: y))
            }
            g.fill(p, with: .color(.white))
        }
    }

    private func strings(_ g: inout GraphicsContext, pulse: Double) {
        for i in 0..<6 {
            var p = Path()
            let x = Double(i) * 3.5
            p.move(to: CGPoint(x: 107 + x, y: 160))
            p.addCurve(to: CGPoint(x: 242 + x, y: -10),
                       control1: CGPoint(x: 189 + x + 10*pulse, y: 71),
                       control2: CGPoint(x: 125 + x, y: 42))
            g.stroke(p, with: .color(style.label.opacity(0.82)), lineWidth: 1.1)
        }
    }

    private func horn(_ g: inout GraphicsContext, pulse: Double) {
        for (i, a) in [-1.16, -0.54, 0.01].enumerated() {
            var flash = g
            flash.translateBy(x: 135, y: 55)
            flash.rotate(by: .radians(a))
            let reach = Double(30 + i * 4) + 10*pulse
            var p = Path()
            p.move(to: .zero)
            p.addLine(to: CGPoint(x: reach, y: -7))
            p.addLine(to: CGPoint(x: reach - 5, y: 6))
            p.closeSubpath()
            flash.fill(p, with: .color([style.ink, Color.white, style.label][i]))
        }
    }
}
