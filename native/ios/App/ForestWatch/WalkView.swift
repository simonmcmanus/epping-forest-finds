import SwiftUI

/// The app's dark tokens (css/base.css) on a black watch face.
enum Palette {
    static let ink = Color(red: 233 / 255, green: 236 / 255, blue: 239 / 255)
    static let muted = Color(red: 169 / 255, green: 176 / 255, blue: 184 / 255)
    static let cta = Color(red: 228 / 255, green: 204 / 255, blue: 133 / 255)
    static let line = Color(red: 59 / 255, green: 67 / 255, blue: 76 / 255)
    static let verified = Color(red: 96 / 255, green: 184 / 255, blue: 129 / 255)
    static let treeFill = Color(red: 61 / 255, green: 84 / 255, blue: 105 / 255)
}

struct WalkView: View {
    @ObservedObject var model: WalkModel
    /// True with the wrist down (always-on display).
    @Environment(\.isLuminanceReduced) private var dimmed

    var body: some View {
        VStack(spacing: 4) {
            header
            content
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .padding(.horizontal, 8)
        .foregroundStyle(Palette.ink)
        .opacity(dimmed ? 0.55 : 1)
        .background(Color.black)
        .overlay {
            if let reward = model.reward {
                CoinMomentView(coins: reward.coins) { model.dismissReward(reward) }
                    .id(reward.earnedAt)
            }
        }
    }

    /// The walk's title and progress. The system draws the time beside the title.
    @ViewBuilder private var header: some View {
        if model.screen != .noWalk, let title = model.walk.snapshot?.title {
            VStack(alignment: .leading, spacing: 6) {
                Text(title)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Palette.muted)
                    .lineLimit(1)
                    .padding(.trailing, 48)
                HStack(spacing: 3) {
                    ForEach(model.walk.stops.indices, id: \.self) { position in
                        Capsule()
                            .fill(model.walk.isReached(position) ? Palette.verified
                                  : position == model.walk.nextStop ? Palette.cta : Palette.line)
                            .frame(height: 4)
                    }
                }
                .accessibilityElement()
                .accessibilityLabel("\(model.walk.reachedCount) of \(model.walk.stops.count) stops reached")
            }
        }
    }

    @ViewBuilder private var content: some View {
        switch model.screen {
        case .noWalk:
            message(title: "No walk yet", text: "Open a walk on your iPhone") {
                Image("Walking").resizable().scaledToFit().frame(width: 64, height: 64).accessibilityHidden(true)
            }
        case .locationOff:
            notice(title: "Location is off",
                   text: "On your Watch, open Settings, then Privacy & Security, then Location Services, and allow Epping Forest Finds.")
        case .preciseLocationOff:
            notice(title: "Precise location is off",
                   text: "On your Watch, open Settings, then Privacy & Security, then Location Services, then Epping Forest Finds, and turn on Precise Location.")
        case .healthOff:
            ScrollView {
                VStack(spacing: 6) {
                    name("Health access is off")
                    subtitle("The arrow will stop when your wrist is down. To change this, open Settings on your Watch, then Health, then Apps, and allow Epping Forest Finds.")
                    primaryButton("Continue") { model.dismissHealthNotice() }
                }
            }
        case let .finished(title, stops, story):
            let summary = message(title: "Walk finished", text: stops == 1 ? title : "\(title)\nAll \(stops) stops reached") {
                tick
            }
            if let story = story {
                ScrollView {
                    VStack(spacing: 2) {
                        summary
                        storyText(story)
                    }
                    .frame(maxWidth: .infinity)
                }
            } else {
                summary
            }
        case let .checkedIn(number, total, next, story):
            VStack(spacing: 2) {
                if let story = story {
                    // The story scrolls; "Next stop" stays put below it.
                    ScrollView {
                        VStack(spacing: 2) {
                            tick
                            subtitle("Stop \(number) of \(total) reached")
                            storyText(story)
                            subtitle("Next")
                            name(next)
                        }
                        .frame(maxWidth: .infinity)
                    }
                    // A new stop starts at the top.
                    .id(number)
                } else {
                    tick
                    subtitle("Stop \(number) of \(total) reached")
                    subtitle("Next")
                    name(next)
                    Spacer(minLength: 2)
                }
                primaryButton("Next stop") { model.showNextStop() }
            }
        case let .weakSignal(stop):
            endable {
                message(title: stop, text: "Waiting for a clearer location fix") {
                    ProgressView().tint(Palette.cta)
                }
            }
        case let .arrived(number, stop):
            endable { VStack(spacing: 2) {
                Text("\(number)")
                    .font(.system(size: 22, weight: .bold, design: .serif))
                    .frame(width: 42, height: 42)
                    .background(Circle().fill(Palette.treeFill))
                name(stop)
                subtitle("You’ve arrived")
                Spacer(minLength: 2)
                primaryButton("I’m here") { model.checkIn() }
            } }
        case let .following(metres, arrow, stop):
            endable { VStack(spacing: 2) {
                if let arrow = arrow {
                    Arrow()
                        .fill(dimmed ? Palette.muted : Palette.cta)
                        .aspectRatio(1, contentMode: .fit)
                        .rotationEffect(.degrees(arrow))
                        .animation(dimmed ? nil : .easeOut(duration: 0.2), value: arrow)
                        .frame(maxHeight: 76)
                        .accessibilityLabel(direction(arrow))
                } else {
                    Spacer(minLength: 0)
                }
                Text(Geo.format(metres))
                    .font(.system(size: 38, weight: .bold).monospacedDigit())
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
                name(stop)
                Spacer(minLength: 0)
            } }
        }
    }

    /// The content at full height, with "End walk" below it, reached by scrolling.
    private func endable<Content: View>(@ViewBuilder _ content: @escaping () -> Content) -> some View {
        GeometryReader { space in
            ScrollView {
                VStack(spacing: 12) {
                    content()
                        .frame(width: space.size.width, height: space.size.height)
                    Button(action: model.endWalk) {
                        Text("End walk")
                            .font(.footnote)
                            .foregroundStyle(Palette.muted)
                            .frame(maxWidth: .infinity, minHeight: 36)
                            .background(Capsule().stroke(Palette.line))
                            .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    private var tick: some View {
        Image(systemName: "checkmark")
            .font(.system(size: 18, weight: .bold))
            .foregroundStyle(.white)
            .frame(width: 34, height: 34)
            .background(Circle().fill(Palette.verified))
            .accessibilityHidden(true)
    }

    /// A stop's name, in the serif face.
    private func name(_ text: String) -> some View {
        Text(text)
            .font(.system(.headline, design: .serif).weight(.bold))
            .multilineTextAlignment(.center)
            .lineLimit(2)
            .minimumScaleFactor(0.7)
    }

    private func storyText(_ text: String) -> some View {
        Text(text)
            .font(.footnote)
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.vertical, 4)
    }

    private func subtitle(_ text: String) -> some View {
        Text(text)
            .font(.footnote)
            .foregroundStyle(Palette.muted)
            .multilineTextAlignment(.center)
    }

    private func message<Icon: View>(title: String, text: String, @ViewBuilder icon: () -> Icon) -> some View {
        VStack(spacing: 6) {
            icon()
            name(title)
            subtitle(text)
        }
    }

    private func notice(title: String, text: String) -> some View {
        ScrollView {
            VStack(spacing: 6) {
                name(title)
                subtitle(text)
            }
        }
    }

    private func primaryButton(_ label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(label)
                .font(.headline)
                .foregroundStyle(.black)
                .frame(maxWidth: .infinity, minHeight: 40)
                .background(Capsule().fill(Palette.cta))
        }
        .buttonStyle(.plain)
    }

    private func direction(_ degrees: Double) -> String {
        let turn = (degrees.truncatingRemainder(dividingBy: 360) + 360).truncatingRemainder(dividingBy: 360)
        let names = ["Ahead", "Ahead and right", "Right", "Behind and right", "Behind", "Behind and left", "Left", "Ahead and left"]
        return names[Int((turn + 22.5) / 45) % 8]
    }
}

/// The mockup's arrow, pointing up, on a 100 by 100 grid.
private struct Arrow: Shape {
    func path(in rect: CGRect) -> Path {
        let point = { (x: CGFloat, y: CGFloat) in CGPoint(x: rect.minX + rect.width * x / 100, y: rect.minY + rect.height * y / 100) }
        var path = Path()
        path.move(to: point(50, 6))
        path.addLine(to: point(82, 88))
        path.addLine(to: point(50, 70))
        path.addLine(to: point(18, 88))
        path.closeSubpath()
        return path
    }
}
