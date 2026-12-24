import ActivityKit
import SwiftUI
import WidgetKit

/// The app's colours (css/base.css), light and dark.
private enum Palette {
    static let surface = dynamic(0xffffff, 0x1c2025)
    static let ink = dynamic(0x1f2226, 0xe9ecef)
    static let muted = dynamic(0x62666d, 0xa9b0b8)
    static let line = dynamic(0xcdcac4, 0x3b434c)
    static let green = dynamic(0x205b3c, 0x9fd3b3)
    // The Dynamic Island is always black.
    static let islandMuted = Color(uiColor(0xa9b0b8))
    static let islandLine = Color(uiColor(0x3b434c))
    static let islandGreen = Color(uiColor(0x9fd3b3))

    private static func uiColor(_ hex: Int) -> UIColor {
        UIColor(red: CGFloat((hex >> 16) & 0xff) / 255, green: CGFloat((hex >> 8) & 0xff) / 255, blue: CGFloat(hex & 0xff) / 255, alpha: 1)
    }

    private static func dynamic(_ light: Int, _ dark: Int) -> Color {
        Color(UIColor { $0.userInterfaceStyle == .dark ? uiColor(dark) : uiColor(light) })
    }
}

private struct Coins: View {
    let text: String?

    var body: some View {
        if let text = text {
            HStack(spacing: 4) {
                Image("Coin").resizable().scaledToFit().frame(width: 18, height: 18)
                Text(text).font(.subheadline.weight(.semibold))
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(text) coins")
        }
    }
}

private struct Segments: View {
    let bars: [Bool]
    let current: Int?
    let done: Color
    let ahead: Color
    let here: Color

    var body: some View {
        HStack(spacing: 3) {
            ForEach(Array(bars.enumerated()), id: \.offset) { index, reached in
                Capsule().fill(reached ? done : index == current ? here : ahead).frame(height: 4)
            }
        }
        .accessibilityHidden(true)
    }
}

/// iOS 16 calls state that has not been refreshed stale: the app has stopped, so its distance is no longer shown.
private struct Words {
    let headline: String
    let detail: String
    let distance: String?
    let others: [String]
    let linkTitle: String?

    init(_ context: ActivityViewContext<ForestWalkActivityAttributes>) {
        let state = context.state
        var stale = false
        if #available(iOS 16.2, *) { stale = context.isStale && state.distance != nil }
        headline = stale ? "Looking for your location" : state.headline
        detail = stale ? state.position : state.detail
        distance = stale ? nil : state.distance
        others = stale ? [] : state.others ?? []
        linkTitle = stale && state.others != nil ? nil : state.linkTitle
    }
}

/// The lock screen's first line: the card's title, when it stops and the coins.
private struct CardHeader: View {
    let state: ForestWalkActivityAttributes.ContentState

    var body: some View {
        HStack {
            Text(state.title).font(.subheadline).foregroundColor(Palette.muted).lineLimit(1)
            Spacer()
            if let trailing = state.trailing {
                Text(trailing).font(.subheadline).foregroundColor(Palette.muted).lineLimit(1)
            }
            Coins(text: state.coins).foregroundColor(Palette.ink)
        }
    }
}

/// The nearby-trees lock screen card. The system cuts a card off at 160 pt, so lines do not wrap (bar the waiting
/// sentence) and text stops growing early, soonest when there are rows of further trees.
private struct NearbyCard: View {
    let state: ForestWalkActivityAttributes.ContentState
    let words: Words

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            CardHeader(state: state)
            Text(words.headline).font(Fonts.heading(20)).foregroundStyle(Theme.ink)
                .lineLimit(1).minimumScaleFactor(0.7)
                .padding(.top, Space.s1)
            // Only the waiting states come without a detail line.
            if words.detail.isEmpty {
                detail("Trees show once your phone knows where you are")
            } else if words.detail == words.distance {
                Text(words.detail).font(.subheadline.weight(.bold)).foregroundStyle(Theme.forestInk).lineLimit(1)
            } else {
                detail(words.detail)
            }
            if !words.others.isEmpty {
                VStack(spacing: Space.s1) {
                    ForEach(Array(words.others.enumerated()), id: \.offset) { _, line in
                        Hairline()
                        row(line)
                    }
                }
                .padding(.top, Space.s1)
            }
            if let title = words.linkTitle, let url = state.linkURL {
                Link(destination: url) {
                    Text(title).font(.subheadline.weight(.bold)).foregroundStyle(Theme.rewardInk)
                        .lineLimit(1).minimumScaleFactor(0.7)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, Space.s2)
                        .background(RoundedRectangle(cornerRadius: Space.s3).fill(Theme.rewardTint))
                        .overlay(RoundedRectangle(cornerRadius: Space.s3).strokeBorder(Theme.amberLine, lineWidth: 1.5))
                }
                .padding(.top, Space.s2)
            }
        }
        .padding(.horizontal, Space.s4)
        .padding(.vertical, Space.s3)
        .dynamicTypeSize(...(words.others.isEmpty ? DynamicTypeSize.xLarge : .large))
    }

    private func detail(_ text: String) -> some View {
        Text(text).font(.subheadline).foregroundStyle(Theme.muted).lineLimit(2)
            .fixedSize(horizontal: false, vertical: true)
    }

    /// A further tree arrives as "name · tag N · distance": the distance goes to the right-hand edge.
    private func row(_ line: String) -> some View {
        let cut = line.range(of: " · ", options: .backwards)
        return HStack(spacing: Space.s2) {
            Text(cut.map { String(line[..<$0.lowerBound]) } ?? line).foregroundStyle(Theme.ink).lineLimit(1)
            Spacer(minLength: 0)
            Text(cut.map { String(line[$0.upperBound...]) } ?? "").foregroundStyle(Theme.muted).lineLimit(1).fixedSize()
        }
        .font(.subheadline)
        .accessibilityElement(children: .combine)
    }
}

struct ForestWalkLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: ForestWalkActivityAttributes.self) { context in
            let state = context.state
            let words = Words(context)
            Group {
                if state.others != nil {
                    NearbyCard(state: state, words: words)
                } else {
                    VStack(alignment: .leading, spacing: 4) {
                        CardHeader(state: state)
                        Text(words.headline).font(.headline).foregroundColor(Palette.ink).lineLimit(2)
                        if !words.detail.isEmpty {
                            Text(words.detail).font(.subheadline).foregroundColor(Palette.muted).lineLimit(1)
                        }
                        if let caption = state.caption {
                            Text(caption).font(.footnote).foregroundColor(Palette.green).lineLimit(1)
                        }
                        if let title = words.linkTitle, let url = state.linkURL {
                            Link(title, destination: url).font(.subheadline.weight(.semibold)).foregroundColor(Palette.green)
                        }
                        if !state.bars.isEmpty {
                            Segments(bars: state.bars, current: state.current, done: Palette.green, ahead: Palette.line, here: Palette.muted)
                                .padding(.top, 4)
                        }
                    }
                    .padding(16)
                }
            }
            .activityBackgroundTint(Palette.surface)
            .activitySystemActionForegroundColor(Palette.ink)
            .widgetURL(state.url)
        } dynamicIsland: { context in
            let state = context.state
            let words = Words(context)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Text(words.distance ?? "").font(.headline)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Coins(text: state.coins)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(words.headline).font(.headline).lineLimit(2)
                        // A walk says where in the walk it is; the nearby trees say how far, or what to look for.
                        Text(state.others != nil && !words.detail.isEmpty ? words.detail : state.position.isEmpty ? state.title : "\(state.title) · \(state.position)")
                            .font(.footnote).foregroundColor(Palette.islandMuted).lineLimit(1)
                        if let title = words.linkTitle, let url = state.linkURL {
                            Link(title, destination: url).font(.footnote.weight(.semibold)).foregroundColor(Palette.islandGreen)
                        }
                        Segments(bars: state.bars, current: state.current, done: Palette.islandGreen, ahead: Palette.islandLine, here: Palette.islandMuted)
                    }
                }
            } compactLeading: {
                Image(systemName: state.symbol ?? "figure.walk").foregroundColor(Palette.islandGreen).accessibilityLabel(state.title)
            } compactTrailing: {
                Text(words.distance ?? "")
            } minimal: {
                Image(systemName: state.symbol ?? "figure.walk").foregroundColor(Palette.islandGreen).accessibilityLabel(state.title)
            }
            .widgetURL(state.url)
        }
    }
}
