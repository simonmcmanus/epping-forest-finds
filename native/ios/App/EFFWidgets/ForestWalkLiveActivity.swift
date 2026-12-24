import ActivityKit
import AppIntents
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
    // The Apple Watch is always dark: the dark tokens whatever the iPhone is set to.
    static let watchCard = Color(uiColor(0x242a30)) // --surface-soft
    static let watchCardGold = Color(uiColor(0x3a3114)) // --current-soft
    static let watchInk = Color(uiColor(0xe9ecef)) // --ink
    static let watchMuted = Color(uiColor(0xa9b0b8)) // --muted
    static let watchLine = Color(uiColor(0x3b434c)) // --line
    static let watchTint = Color(uiColor(0x2b323a)) // --surface-tint
    static let watchArrow = Color(uiColor(0x9fd3b3)) // --nearest-walk-ink
    static let watchGold = Color(uiColor(0xf0c85a)) // --current-ink
    static let watchGoldTint = Color(uiColor(0xf0b83a)).opacity(0.16) // --gold-tint
    static let watchOkFill = Color(uiColor(0x1f3a2b)) // --ok-bg
    static let watchOkInk = Color(uiColor(0x8fd1a5)) // --ok-ink
    static let watchReached = Color(uiColor(0x60b881)) // --verified-green
    static let forestDeep = Color(uiColor(0x205b3c)) // --forest-deep
    static let onForest = Color(uiColor(0xffffff))

    private static func uiColor(_ hex: Int) -> UIColor {
        UIColor(red: CGFloat((hex >> 16) & 0xff) / 255, green: CGFloat((hex >> 8) & 0xff) / 255, blue: CGFloat(hex & 0xff) / 255, alpha: 1)
    }

    private static func dynamic(_ light: Int, _ dark: Int) -> Color {
        Color(UIColor { $0.userInterfaceStyle == .dark ? uiColor(dark) : uiColor(light) })
    }
}

private struct Coins: View {
    let text: String?
    var size: CGFloat = 18
    var textFont = Font.subheadline.weight(.semibold)

    var body: some View {
        if let text = text {
            HStack(spacing: 4) {
                Image("Coin").resizable().scaledToFit().frame(width: size, height: size)
                Text(text).font(textFont)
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
    let near: [ForestWalkActivityAttributes.NearbyItem]
    let walk: ForestWalkActivityAttributes.NearbyItem?
    let linkTitle: String?

    init(_ context: ActivityViewContext<ForestWalkActivityAttributes>) {
        let state = context.state
        var stale = false
        if #available(iOS 16.2, *) { stale = context.isStale && state.distance != nil }
        headline = stale ? "Looking for your location" : state.headline
        detail = stale ? state.position : state.detail
        distance = stale ? nil : state.distance
        near = stale ? [] : state.near ?? []
        walk = stale ? nil : state.walk
        linkTitle = stale && state.others != nil ? nil : state.linkTitle
    }
}

/// The activity's content: the lock screen card, or from iOS 18 the Watch's small one.
private struct ActivityCard: View {
    let context: ActivityViewContext<ForestWalkActivityAttributes>

    var body: some View {
        if #available(iOS 18.0, *) {
            FamilyCard(context: context)
        } else {
            LockScreenCard(context: context)
        }
    }
}

@available(iOS 18.0, *)
private struct FamilyCard: View {
    @Environment(\.activityFamily) var family
    let context: ActivityViewContext<ForestWalkActivityAttributes>

    var body: some View {
        if family == .small {
            WatchCard(context: context)
        } else {
            LockScreenCard(context: context)
        }
    }
}

private struct LockScreenCard: View {
    let context: ActivityViewContext<ForestWalkActivityAttributes>

    var body: some View {
        let state = context.state
        let words = Words(context)
        Group {
            if state.others != nil {
                NearbyCard(state: state, words: words)
            } else {
                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text(state.title).font(.subheadline).foregroundColor(Palette.muted).lineLimit(1)
                        Spacer()
                        if let trailing = state.trailing {
                            Text(trailing).font(.subheadline).foregroundColor(Palette.muted).lineLimit(1)
                        }
                        Coins(text: state.coins).foregroundColor(Palette.ink)
                        // A finished walk has nothing left to end.
                        if state.glance?.face != .finished {
                            EndWalk(walkId: context.attributes.walkId)
                        }
                    }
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
        .activityBackgroundTint(state.others != nil ? Theme.panel : Palette.surface)
        .activitySystemActionForegroundColor(Palette.ink)
        .widgetURL(state.url)
    }
}

/// An arrowhead pointing up, on the mockup's 24-unit grid centred on the dial.
private struct Arrowhead: Shape {
    func path(in rect: CGRect) -> Path {
        let unit = min(rect.width, rect.height) / 24
        func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: rect.midX + x * unit, y: rect.midY + y * unit) }
        var path = Path()
        path.move(to: point(0, -9))
        path.addLine(to: point(7, 8))
        path.addLine(to: point(0, 4.5))
        path.addLine(to: point(-7, 8))
        path.closeSubpath()
        return path
    }
}

/// The Apple Watch Smart Stack card: a round dial, the distance and place, then progress and coins. It is about 165 x 72
/// points on a 41 mm Watch, so sizes are fixed and every line may shrink.
private struct WatchCard: View {
    let context: ActivityViewContext<ForestWalkActivityAttributes>

    private var state: ForestWalkActivityAttributes.ContentState { context.state }
    private var words: Words { Words(context) }

    /// The app has stopped refreshing the card: it gives no distance and no arrow, whatever it last said.
    private var lostFix: Bool {
        if #available(iOS 16.2, *) { return context.isStale && (state.distance != nil || state.glance?.distance != nil) }
        return false
    }

    private var glance: ForestGlance {
        guard !lostFix, let glance = state.glance else { return ForestGlance(face: .message) }
        return glance
    }

    var body: some View {
        ViewThatFits(in: .vertical) {
            layout(dial: 48, number: 27)
            // The text column is the taller one, so the distance shrinks too.
            layout(dial: 40, number: 21)
        }
        .padding(.horizontal, Space.s2)
        .padding(.vertical, Space.s1)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .activityBackgroundTint(glance.face == .coinTree ? Palette.watchCardGold : Palette.watchCard)
        .activitySystemActionForegroundColor(Palette.watchInk)
        .widgetURL(state.url)
    }

    private func layout(dial size: CGFloat, number: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: Space.s1) {
            HStack(spacing: Space.s2) {
                dial.frame(width: 48, height: 48).scaleEffect(size / 48).frame(width: size, height: size)
                VStack(alignment: .leading, spacing: 0) { lines(number: number) }
                Spacer(minLength: 0)
            }
            footer
        }
    }

    @ViewBuilder private var dial: some View {
        switch glance.face {
        case .way where glance.arrow != nil:
            arrow(glance.arrow ?? 0, northUp: glance.northUp ?? true)
        case .coinTree:
            ZStack {
                Circle().fill(Palette.watchGoldTint)
                Image("Coin").resizable().scaledToFit().frame(width: 39, height: 39)
            }
            .accessibilityHidden(true)
        case .checkedIn:
            symbol("checkmark", on: Palette.watchOkFill, in: Palette.watchOkInk)
        default:
            // Finished, or nothing to point at: the walk's walker, the nearby card's leaf.
            symbol(state.symbol ?? "figure.walk", on: Palette.watchOkFill, in: Palette.watchOkInk)
        }
    }

    private func symbol(_ name: String, on fill: Color, in ink: Color) -> some View {
        ZStack {
            Circle().fill(fill)
            Image(systemName: name).font(.system(size: 24, weight: .bold)).foregroundColor(ink)
        }
        .accessibilityHidden(true)
    }

    private func arrow(_ degrees: Double, northUp: Bool) -> some View {
        ZStack {
            if northUp {
                Circle().fill(Palette.watchTint)
                Circle().strokeBorder(Palette.watchLine, lineWidth: 2)
                Text("N").font(.system(size: 10, weight: .heavy)).foregroundColor(Palette.watchInk)
                    .frame(maxHeight: .infinity, alignment: .top)
                    .padding(.top, 2)
                Arrowhead().fill(Palette.watchArrow).frame(width: 28, height: 28)
                    .rotationEffect(.degrees(degrees))
                    .offset(y: 3)
            } else {
                Circle().fill(Palette.forestDeep)
                Arrowhead().fill(Palette.onForest).frame(width: 31, height: 31)
                    .rotationEffect(.degrees(degrees))
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(ForestGlance.direction(degrees, northUp: northUp))
    }

    @ViewBuilder private func lines(number: CGFloat) -> some View {
        switch glance.face {
        case .way, .coinTree:
            distance(glance.distance ?? "", size: number)
            second(glance.name ?? "")
        case .checkedIn:
            title("Checked in", lines: 1)
            if let next = glance.distance {
                second("Next: \(next)")
            }
        case .finished:
            title(words.headline, lines: 1)
            second(words.detail)
        case .message:
            title(lostFix ? "Looking for your location" : words.headline, lines: 2)
        }
    }

    /// "1.4km", the unit smaller and muted.
    private func distance(_ text: String, size: CGFloat) -> some View {
        let unit = text.hasSuffix("km") ? "km" : text.hasSuffix("m") ? "m" : ""
        let number = Text(String(text.dropLast(unit.count)))
            .font(.custom("RobotoSlab-Bold", fixedSize: size))
            .foregroundColor(Palette.watchInk)
        let small = Text(unit)
            .font(.custom("RobotoSlab-Bold", fixedSize: 15))
            .foregroundColor(Palette.watchMuted)
        return (number + small).lineLimit(1).minimumScaleFactor(0.6)
    }

    private func title(_ text: String, lines: Int) -> some View {
        Text(text).font(.custom("RobotoSlab-Bold", fixedSize: 15)).foregroundColor(Palette.watchInk)
            .lineLimit(lines).minimumScaleFactor(0.7)
    }

    private func second(_ text: String) -> some View {
        Text(text).font(.system(size: 12, weight: .semibold)).foregroundColor(Palette.watchInk)
            .lineLimit(1).minimumScaleFactor(0.7)
    }

    /// The coin line where there is one; otherwise the walk's progress and coins, or what to do without a distance.
    @ViewBuilder private var footer: some View {
        if let note = glance.note {
            HStack(spacing: Space.s1) {
                // The coin is already on the dial at a coin tree.
                if glance.face != .coinTree {
                    Image("Coin").resizable().scaledToFit().frame(width: 14, height: 14).accessibilityHidden(true)
                }
                Text(note).font(.system(size: 11, weight: .bold)).foregroundColor(Palette.watchGold)
                    .lineLimit(1).minimumScaleFactor(0.7)
            }
            .frame(maxWidth: .infinity)
        } else if !state.bars.isEmpty {
            HStack(spacing: Space.s2) {
                Segments(bars: state.bars, current: state.current, done: Palette.watchReached, ahead: Palette.watchLine,
                         here: Palette.watchGold)
                Coins(text: state.coins, size: 14, textFont: .system(size: 12, weight: .bold))
                    .foregroundColor(Palette.watchGold)
                    .lineLimit(1)
                    .fixedSize()
            }
        } else if glance.face == .message && !words.detail.isEmpty {
            Text(words.detail).font(.system(size: 11)).foregroundColor(Palette.watchMuted)
                .lineLimit(1).minimumScaleFactor(0.7)
        }
    }
}

/// "End walk" on the walk card: opens the app, which stops following the walk and can then start the nearby card
/// (iOS only lets a new Live Activity start in the foreground). The capsule and its tap area reach past the text into the
/// card's own spacing, so the header row is no taller.
private struct EndWalk: View {
    let walkId: String

    var body: some View {
        if let url = URL(string: "eppingforestfinds://end-walk/\(walkId)") {
            Link(destination: url) {
                Text("End walk").font(.footnote.weight(.semibold)).foregroundStyle(Theme.ink).lineLimit(1)
                    .padding(.horizontal, Space.s3)
                    .padding(.vertical, Space.s1)
                    .overlay(Capsule().strokeBorder(Theme.ink, lineWidth: 1))
                    .padding(.vertical, Space.s1)
                    .contentShape(Rectangle())
            }
            .padding(.vertical, -Space.s2)
            .fixedSize()
        }
    }
}

/// The nearby lock screen card: the closest find large, then at most one more and the nearest walk on small rows. The
/// system cuts a card off at 160 pt, so lines do not wrap (bar the waiting sentence), text stops growing early, soonest
/// when there are rows, and the rows close up when the roomier spacing does not fit.
private struct NearbyCard: View {
    let state: ForestWalkActivityAttributes.ContentState
    let words: Words

    private var closest: ForestWalkActivityAttributes.NearbyItem? { words.near.first }
    private var rows: [ForestWalkActivityAttributes.NearbyItem] {
        Array(words.near.dropFirst()) + (words.walk.map { [$0] } ?? [])
    }

    var body: some View {
        ViewThatFits(in: .vertical) {
            layout(gap: Space.s2)
            layout(gap: Space.s1)
        }
        .dynamicTypeSize(...(rows.isEmpty ? DynamicTypeSize.xLarge : .large))
    }

    private func layout(gap: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(state.title).lineLimit(1)
                Spacer()
                if let trailing = state.trailing { Text(trailing).lineLimit(1) }
                // No height of its own: the card must stay within 160 pt.
                FiltersLink(font: Fonts.small)
            }
            .font(.caption)
            .foregroundStyle(Theme.muted)
            hero.padding(.top, Space.s1)
            if let title = words.linkTitle, let url = state.linkURL {
                verify(title, url)
            }
            if !rows.isEmpty {
                VStack(spacing: 0) {
                    ForEach(Array(rows.enumerated()), id: \.offset) { _, item in
                        Hairline()
                        row(item).padding(.vertical, gap)
                    }
                }
                .padding(.top, gap)
            }
        }
        .padding(.horizontal, Space.s4)
        .padding(.top, Space.s3)
        .padding(.bottom, rows.isEmpty ? Space.s3 : Space.s1)
    }

    /// The closest find, or why there is none.
    private var hero: some View {
        HStack(spacing: Space.s3) {
            // Grey while there is nothing to show.
            picture(closest, side: 40, grey: words.distance == nil && state.verified != true).frame(width: 36, height: 40)
            VStack(alignment: .leading, spacing: 0) {
                Text(closest.flatMap { $0.here ? nil : name($0) } ?? words.headline)
                    .font(Fonts.heading(18)).foregroundStyle(Theme.ink)
                    .lineLimit(1).minimumScaleFactor(0.7)
                if let item = closest, !item.here {
                    let metres = Double(item.metres)
                    walk("\(Format.distance(metres)) · \(Format.walkingTime(metres))")
                        .font(Fonts.strong).foregroundStyle(Theme.forestInk)
                } else {
                    // Only the waiting states come without a detail line.
                    Text(words.detail.isEmpty ? "Shows once your phone knows where you are" : words.detail)
                        .font(Fonts.detail).foregroundStyle(Theme.muted)
                        .lineLimit(2).fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: 0)
            if let coins = closest?.coins { CoinChip(coins: coins, asset: "Coin") }
        }
        .accessibilityElement(children: .combine)
    }

    private func row(_ item: ForestWalkActivityAttributes.NearbyItem) -> some View {
        HStack(spacing: Space.s3) {
            picture(item, side: 20).frame(width: 20, height: 20)
            Text(name(item)).fontWeight(.semibold).foregroundStyle(Theme.ink).lineLimit(1).minimumScaleFactor(0.85)
            Spacer(minLength: 0)
            walk(Format.walkingTime(Double(item.metres))).foregroundStyle(Theme.muted)
            if let coins = item.coins { CoinChip(coins: coins, asset: "Coin") }
        }
        .font(Fonts.detail)
        .accessibilityElement(children: .combine)
    }

    /// The tree from the asset catalog; a place or walk has its picture from the widget's data, drawn down to size.
    private func picture(_ item: ForestWalkActivityAttributes.NearbyItem?, side: CGFloat, grey: Bool = false) -> Picture {
        if let icon = item?.icon { return Picture(path: "icons/\(icon).png", points: side, grey: grey) }
        return Picture(asset: "Tree", grey: grey)
    }

    private func name(_ item: ForestWalkActivityAttributes.NearbyItem) -> String {
        item.tag.map { "\(item.name), tag \($0)" } ?? item.name
    }

    /// A walking time followed by the app's walking figure.
    private func walk(_ text: String) -> some View {
        HStack(spacing: Space.s1) {
            Text(text).lineLimit(1).accessibilityLabel("\(text) walk")
            Walker(asset: "Walker")
        }
        .fixedSize()
    }

    /// Within 10 m of a tree: a button that verifies it there and then, else a link that opens the app at it.
    @ViewBuilder private func verify(_ fallback: String, _ url: URL) -> some View {
        let coins = closest?.coins
        let title = coins.map { $0 == 1 ? "Verify the tree to earn a coin" : "Verify the tree to earn \($0) coins" } ?? fallback
        let capsule = Text(title).font(.subheadline.weight(.bold)).foregroundStyle(Theme.rewardInk)
            .lineLimit(1).minimumScaleFactor(0.7)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, Space.s3)
            .padding(.vertical, Space.s2)
            .background(Capsule().fill(Theme.rewardTint))
            .overlay(Capsule().strokeBorder(Theme.amberLine, lineWidth: 1.5))
        if #available(iOS 17.0, *), let tree = state.verifyKey {
            Button(intent: ForestVerifyTreeIntent(tree: tree)) { capsule }
                .buttonStyle(.plain)
                .padding(.top, Space.s2)
        } else {
            Link(destination: url) { capsule }
                .padding(.top, Space.s2)
        }
    }
}

struct ForestWalkLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: ForestWalkActivityAttributes.self) { context in
            ActivityCard(context: context)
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
                        // A walk says where in the walk it is; the nearby card says how far, or what to look for.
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
        .onAppleWatch()
    }
}

private extension WidgetConfiguration {
    /// Offers the card to the Apple Watch Smart Stack in its own layout (iOS 18). Without this the Watch shows the
    /// system's compact one. An availability check is the one case where the two returns may differ in type (SE-0360).
    func onAppleWatch() -> some WidgetConfiguration {
        if #available(iOS 18.0, *) {
            return supplementalActivityFamilies([.small])
        }
        return self
    }
}
