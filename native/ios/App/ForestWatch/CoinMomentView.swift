import SwiftUI

/// The coin-earned moment over the walk screen: the coin springs up and spins, throws leaves and a gold ring, shows "+N",
/// then drops away. With Reduce Motion, the coin and "+N" only fade in and out. A tap dismisses it.
struct CoinMomentView: View {
    let coins: Int
    let done: () -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    @AccessibilityFocusState private var focused: Bool
    @State private var start = Date()

    // Seconds from appearing.
    private static let popEnd = 0.5
    private static let burstStart = 0.45
    private static let burstEnd = 1.3
    private static let leaveStart = 1.9
    private static let end = 2.4
    private static let leaves = 10

    var body: some View {
        GeometryReader { space in
            TimelineView(.animation) { timeline in
                // With VoiceOver the moment stays until dismissed, so it holds before the coin drops away.
                let elapsed = timeline.date.timeIntervalSince(start)
                scene(at: voiceOver ? min(elapsed, CoinMomentView.leaveStart) : elapsed, in: space.size)
                    .frame(width: space.size.width, height: space.size.height)
            }
        }
        .ignoresSafeArea()
        .contentShape(Rectangle())
        .onTapGesture { done() }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(CoinMoment.announcement(coins))
        .accessibilityHint("Dismisses")
        .accessibilityAddTraits([.isButton, .isModal])
        .accessibilityAction { done() }
        // Focus alone reads it: an announcement as well would say it twice.
        .accessibilityFocused($focused)
        .task {
            if voiceOver {
                focused = true
                return
            }
            try? await Task.sleep(nanoseconds: UInt64(CoinMomentView.end * 1_000_000_000))
            if !Task.isCancelled { done() }
        }
    }

    private func scene(at time: Double, in size: CGSize) -> some View {
        let side = Double(min(size.width, size.height)) * 0.46
        let leaving = reduceMotion ? 0 : easeIn(progress(time, CoinMomentView.leaveStart, CoinMomentView.end))
        let burst = progress(time, CoinMomentView.burstStart, CoinMomentView.burstEnd)
        let appear = progress(time, 0, 0.2)
        let gone = progress(time, CoinMomentView.leaveStart, CoinMomentView.end)
        let fade = min(appear, 1 - gone)
        let pill = min(progress(time, CoinMomentView.burstStart, CoinMomentView.burstStart + 0.15), 1 - gone)

        return ZStack {
            Color.black.opacity(0.82 * fade)
            if !reduceMotion && burst > 0 && burst < 1 {
                burstView(burst, side: side)
            }
            coin(at: time, side: side, leaving: leaving, fade: fade)
            Text("+\(coins)")
                .font(.title3.weight(.bold).monospacedDigit())
                .foregroundStyle(.black)
                .padding(.horizontal, 12)
                .padding(.vertical, 4)
                .background(Capsule().fill(Palette.cta))
                .opacity(reduceMotion ? fade : pill)
                .offset(y: CGFloat(side * 0.5 + 18))
        }
    }

    private func coin(at time: Double, side: Double, leaving: Double, fade: Double) -> some View {
        let pop = reduceMotion ? 1 : spring(progress(time, 0, CoinMomentView.popEnd))
        let turn = reduceMotion ? 0 : 360 * easeOut(progress(time, 0, CoinMomentView.popEnd)) + 360 * leaving
        let scale = max(0.01, (0.2 + 0.8 * pop) * (1 - 0.75 * leaving))
        let rise = (1 - pop) * side * 0.9 + leaving * side * 1.1
        // With motion it stays solid while it drops, and fades only at the very end.
        let solid = min(progress(time, 0, 0.1), 1 - progress(time, CoinMomentView.end - 0.15, CoinMomentView.end))

        return Image("CoinFront")
            .resizable()
            .scaledToFit()
            .frame(width: CGFloat(side), height: CGFloat(side))
            .rotation3DEffect(.degrees(turn), axis: (x: 0, y: 1, z: 0))
            .scaleEffect(CGFloat(scale))
            .offset(y: CGFloat(rise))
            .opacity(reduceMotion ? fade : solid)
    }

    /// The gold ring and the leaves flying out from behind the coin; `amount` runs from 0 to 1.
    private func burstView(_ amount: Double, side: Double) -> some View {
        let out = easeOut(amount)
        let ring = side * (1 + 0.8 * out)
        let distance = side * (0.55 + 0.35 * out)

        return ZStack {
            Circle()
                .stroke(Palette.cta, lineWidth: 3)
                .frame(width: CGFloat(ring), height: CGFloat(ring))
            ForEach(0..<CoinMomentView.leaves, id: \.self) { index in
                leaf(index, side: side, distance: distance)
            }
        }
        .opacity(1 - amount * amount)
    }

    private func leaf(_ index: Int, side: Double, distance: Double) -> some View {
        let angle = Double(index) / Double(CoinMomentView.leaves) * 2 * Double.pi + 0.2
        let green = index % 2 == 0
        // Every other leaf flies a little short, so they do not make a second ring.
        let reach = green ? distance : distance * 0.86

        return Leaf()
            .fill(green ? Palette.verified : Palette.cta)
            .frame(width: CGFloat(side * 0.1), height: CGFloat(side * 0.2))
            .rotationEffect(.radians(angle + Double.pi / 2))
            .offset(x: CGFloat(cos(angle) * reach), y: CGFloat(sin(angle) * reach))
    }

    /// How far `time` is from `from` to `to`, held within 0 and 1.
    private func progress(_ time: Double, _ from: Double, _ to: Double) -> Double {
        min(1, max(0, (time - from) / (to - from)))
    }

    private func easeIn(_ amount: Double) -> Double { amount * amount }

    private func easeOut(_ amount: Double) -> Double { 1 - (1 - amount) * (1 - amount) }

    /// Overshoots by about a sixth, then settles at 1.
    private func spring(_ amount: Double) -> Double {
        amount >= 1 ? 1 : 1 - exp(-6 * amount) * cos(10 * amount)
    }
}

/// A leaf pointed at both ends.
private struct Leaf: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: rect.midX, y: rect.minY))
        path.addQuadCurve(to: CGPoint(x: rect.midX, y: rect.maxY), control: CGPoint(x: rect.maxX + rect.width * 0.5, y: rect.midY))
        path.addQuadCurve(to: CGPoint(x: rect.midX, y: rect.minY), control: CGPoint(x: rect.minX - rect.width * 0.5, y: rect.midY))
        path.closeSubpath()
        return path
    }
}
