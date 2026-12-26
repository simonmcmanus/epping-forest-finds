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
    static let watchAccent = Color(uiColor(0x9db8d3)) // --accent
    static let watchAccentSoft = Color(uiColor(0x28323d)) // --accent-soft
    static let watchGold = Color(uiColor(0xf0c85a)) // --current-ink
    static let watchGoldTint = Color(uiColor(0xf0b83a)).opacity(0.16) // --gold-tint
    static let watchOkFill = Color(uiColor(0x1f3a2b)) // --ok-bg
    static let watchOkInk = Color(uiColor(0x8fd1a5)) // --ok-ink
    static let watchReached = Color(uiColor(0x60b881)) // --verified-green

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
    let empty: [String]?
    let story: String?
    let also: ForestWalkActivityAttributes.NearbyItem?

    init(_ context: ActivityViewContext<ForestWalkActivityAttributes>) {
        let state = context.state
        var stale = false
        // So is a verification still "under way" or "not verified" (`verified` false).
        if #available(iOS 16.2, *) { stale = context.isStale && (state.distance != nil || state.empty != nil || state.verified == false) }
        // A picked place's card still says which place once stale.
        var place = stale && state.pill != nil ? state.near?.first : nil
        place?.here = false
        headline = !stale ? state.headline : place.map { item in item.tag.map { "\(item.name), tag \($0)" } ?? item.name }
            ?? "Looking for your location"
        detail = !stale ? state.detail : place != nil ? "Looking for your location" : state.position
        distance = stale ? nil : state.distance
        near = !stale ? state.near ?? [] : place.map { [$0] } ?? []
        walk = stale ? nil : state.walk
        linkTitle = stale && state.others != nil ? nil : state.linkTitle
        empty = stale ? nil : state.empty
        story = stale ? nil : state.story
        also = stale ? nil : state.also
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
            if state.pill != nil {
                DestinationCard(state: state, words: words)
            } else if state.others != nil {
                NearbyCard(state: state, words: words)
            } else {
                WalkCard(context: context, words: words)
            }
        }
        .activityBackgroundTint(Theme.panel)
        .activitySystemActionForegroundColor(Palette.ink)
        .widgetURL(state.url)
    }
}

/// The walk card. A story is added only as far as it fits the system's 160 pt: two lines, then with the rows closed up
/// two or one, else not at all.
private struct WalkCard: View {
    let context: ActivityViewContext<ForestWalkActivityAttributes>
    let words: Words

    private var state: ForestWalkActivityAttributes.ContentState { context.state }

    var body: some View {
        // As the nearby card: text stops growing early, so the card stays within the system's height.
        content.dynamicTypeSize(...DynamicTypeSize.large)
    }

    /// The "Also near" row is the first thing to give way; then the rows close up and the headline takes one line.
    @ViewBuilder private var content: some View {
        if let story = words.story {
            ViewThatFits(in: .vertical) {
                layout(story: story, lines: 2, also: words.also)
                layout(story: story, lines: 2)
                layout(story: story, lines: 2, tight: true)
                layout(story: story, lines: 1, tight: true)
                layout()
                layout(tight: true)
            }
        } else if words.also != nil {
            ViewThatFits(in: .vertical) {
                layout(also: words.also)
                layout(tight: true, also: words.also)
                layout()
                layout(tight: true)
            }
        } else {
            ViewThatFits(in: .vertical) {
                layout()
                layout(tight: true)
            }
        }
    }

    private func layout(story: String? = nil, lines: Int = 0, tight: Bool = false,
                        also: ForestWalkActivityAttributes.NearbyItem? = nil) -> some View {
        VStack(alignment: .leading, spacing: tight ? 0 : 4) {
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
            Text(words.headline).font(.headline).foregroundColor(Palette.ink).lineLimit(story == nil && !tight ? 2 : 1)
                .minimumScaleFactor(tight ? 0.8 : 1)
            if !words.detail.isEmpty {
                Text(words.detail).font(.subheadline).foregroundColor(Palette.muted).lineLimit(1)
            }
            if let caption = state.caption {
                Text(caption).font(.footnote).foregroundColor(Palette.green).lineLimit(1)
            }
            if let story = story {
                Text(story).font(.footnote).foregroundColor(Palette.ink)
                    .lineLimit(lines).fixedSize(horizontal: false, vertical: true)
            }
            if let title = words.linkTitle, let url = state.linkURL {
                Link(title, destination: url).font(.subheadline.weight(.semibold)).foregroundColor(Palette.green)
            }
            if !state.bars.isEmpty {
                Segments(bars: state.bars, current: state.current, done: Palette.green, ahead: Palette.line, here: Palette.muted)
                    .padding(.top, 4)
            }
            if let item = also {
                Hairline().padding(.top, Space.s2)
                AlsoNearRow(item: item, prefix: "Also near: ").padding(.top, Space.s2)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, tight ? Space.s3 : 16)
    }
}

/// Warmer's flame, on the mockup's 24-unit grid centred on the dial.
private struct Flame: Shape {
    func path(in rect: CGRect) -> Path {
        let unit = min(rect.width, rect.height) / 24
        func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: rect.midX + (x - 12) * unit, y: rect.midY + (y - 12) * unit) }
        var path = Path()
        path.move(to: point(13, 2))
        path.addCurve(to: point(20, 15), control1: point(14, 7), control2: point(20, 9))
        // The round foot, from the right through the bottom to the left.
        path.addArc(center: point(12, 15), radius: 8 * unit, startAngle: .degrees(0), endAngle: .degrees(180), clockwise: false)
        path.addCurve(to: point(7, 9), control1: point(4, 12), control2: point(5.5, 10))
        path.addCurve(to: point(9, 12), control1: point(7, 11), control2: point(8, 12))
        path.addCurve(to: point(13, 2), control1: point(9, 8), control2: point(10, 5))
        path.closeSubpath()
        return path
    }
}

/// Colder's snowflake, drawn as lines on the same grid.
private struct Snowflake: Shape {
    func path(in rect: CGRect) -> Path {
        let unit = min(rect.width, rect.height) / 24
        func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: rect.midX + (x - 12) * unit, y: rect.midY + (y - 12) * unit) }
        var path = Path()
        path.addLines([point(12, 2), point(12, 22)])
        path.addLines([point(3.3, 7), point(20.7, 17)])
        path.addLines([point(20.7, 7), point(3.3, 17)])
        path.addLines([point(9, 3.5), point(12, 6.5), point(15, 3.5)])
        path.addLines([point(9, 20.5), point(12, 17.5), point(15, 20.5)])
        return path
    }
}

/// The Apple Watch Smart Stack card: a round dial, the distance and place (under "Warmer" or "Colder" while walking), then
/// progress and coins. It is about 165 x 72
/// points on a 41 mm Watch, so sizes are fixed and every line may shrink.
private struct WatchCard: View {
    let context: ActivityViewContext<ForestWalkActivityAttributes>

    private var state: ForestWalkActivityAttributes.ContentState { context.state }
    private var words: Words { Words(context) }

    /// The app has stopped refreshing the card: it gives no distance and no warmer or colder, whatever it last said.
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
            layout(dial: 48, number: 27, wordAbove: true)
            // The text column is the taller one, so the distance shrinks too.
            layout(dial: 40, number: 21, wordAbove: true)
            // Three lines and the footer do not fit a 41 mm card: the word goes beside the distance.
            layout(dial: 40, number: 21, wordAbove: false)
            // Nor does "Heading to" on a smaller one still.
            layout(dial: 40, number: 21, wordAbove: false, headed: false)
        }
        .padding(.horizontal, Space.s2)
        .padding(.vertical, Space.s1)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .activityBackgroundTint(glance.face == .coinTree ? Palette.watchCardGold : Palette.watchCard)
        .activitySystemActionForegroundColor(Palette.watchInk)
        .widgetURL(state.url)
    }

    private func layout(dial size: CGFloat, number: CGFloat, wordAbove: Bool, headed: Bool = true) -> some View {
        VStack(alignment: .leading, spacing: Space.s1) {
            if headed, let heading = glance.heading {
                Text(heading).font(.system(size: 11)).foregroundColor(Palette.watchInk).lineLimit(1)
            }
            HStack(spacing: Space.s2) {
                dial.frame(width: 48, height: 48).scaleEffect(size / 48).frame(width: size, height: size)
                VStack(alignment: .leading, spacing: 0) { lines(number: number, wordAbove: wordAbove) }
                Spacer(minLength: 0)
            }
            footer
        }
    }

    @ViewBuilder private var dial: some View {
        switch glance.face {
        case .way, .arrived:
            wayDial.accessibilityHidden(true)
        case .coinTree:
            ZStack {
                Circle().fill(Palette.watchGoldTint)
                Image("Coin").resizable().scaledToFit().frame(width: 39, height: 39)
            }
            .accessibilityHidden(true)
        case .checkedIn:
            symbol("checkmark", on: Palette.watchOkFill, in: Palette.watchOkInk)
        default:
            // Finished, or nothing to measure to: the walk's walker, the nearby card's leaf.
            symbol(state.symbol ?? "figure.walk", on: Palette.watchOkFill, in: Palette.watchOkInk)
        }
    }

    /// The flame or snowflake; with neither to say, a place's icon, the app's tree for a tree and its walker for a walk.
    @ViewBuilder private var wayDial: some View {
        switch glance.trend {
        case .warmer?:
            ZStack {
                Circle().fill(Palette.watchGoldTint)
                Flame().fill(Palette.watchGold).frame(width: 28, height: 28)
            }
        case .colder?:
            ZStack {
                Circle().fill(Palette.watchAccentSoft)
                Snowflake().stroke(Palette.watchAccent, style: StrokeStyle(lineWidth: 2.3, lineCap: .round))
                    .frame(width: 28, height: 28)
            }
        case nil:
            ZStack {
                Circle().fill(Palette.watchTint)
                if let icon = glance.icon {
                    placeIcon(icon)
                } else if state.others != nil {
                    Image("Tree").resizable().scaledToFit().frame(width: 32, height: 32)
                } else {
                    Image("Walker").renderingMode(.template).resizable().scaledToFit().frame(width: 26, height: 26)
                        .foregroundColor(Palette.watchInk)
                }
            }
        }
    }

    /// The picture from the widget's data, drawn down to size; a pin where there is none.
    @ViewBuilder private func placeIcon(_ icon: String) -> some View {
        let path = "icons/\(icon).png"
        if FileManager.default.fileExists(atPath: AroundYouProvider.dataFolder.appendingPathComponent(path).path) {
            Picture(path: path, points: 32).frame(width: 32, height: 32)
        } else {
            Image(systemName: "mappin").font(.system(size: 24, weight: .bold)).foregroundColor(Palette.watchInk)
        }
    }

    private func symbol(_ name: String, on fill: Color, in ink: Color) -> some View {
        ZStack {
            Circle().fill(fill)
            Image(systemName: name).font(.system(size: 24, weight: .bold)).foregroundColor(ink)
        }
        .accessibilityHidden(true)
    }

    @ViewBuilder private func lines(number: CGFloat, wordAbove: Bool) -> some View {
        switch glance.face {
        case .way:
            if let trend = glance.trend, !wordAbove {
                HStack(alignment: .firstTextBaseline, spacing: Space.s1) {
                    distance(glance.distance ?? "", size: number)
                    word(trend)
                }
            } else {
                if let trend = glance.trend { word(trend) }
                distance(glance.distance ?? "", size: number)
            }
            second(glance.name ?? "")
        case .coinTree:
            distance(glance.distance ?? "", size: number)
            second(glance.name ?? "")
        case .arrived:
            title("You've arrived", lines: 1)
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
            title(lostFix && state.pill == nil ? "Looking for your location" : words.headline, lines: 2)
        }
    }

    private func word(_ trend: ForestGlance.Trend) -> some View {
        Text(trend == .warmer ? "Warmer" : "Colder")
            .font(.custom("RobotoSlab-Bold", fixedSize: 13))
            .foregroundColor(trend == .warmer ? Palette.watchGold : Palette.watchAccent)
            .lineLimit(1).minimumScaleFactor(0.7)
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
            HeaderPill(title: "End walk", url: url)
        }
    }
}

/// An outlined capsule link in a card's header row. It and its tap area reach past the text into the card's own spacing,
/// so the header row is no taller.
private struct HeaderPill: View {
    let title: String
    let url: URL

    var body: some View {
        Link(destination: url) {
            Text(title).font(.footnote.weight(.semibold)).foregroundStyle(Theme.ink).lineLimit(1)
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

/// The nearby lock screen card: the town's name, then the closest find large and one small row (the nearest walk, else
/// one more find), or the filters' pictures when nothing is within reach. The system cuts a card off at 160 pt, so lines do
/// not wrap (bar the waiting sentence), text stops growing early, soonest when there are rows, and the spacing closes up
/// when the roomier one does not fit. At a tree with a story, the story takes the walk row's place where both do not fit.
private struct NearbyCard: View {
    let state: ForestWalkActivityAttributes.ContentState
    let words: Words

    private var closest: ForestWalkActivityAttributes.NearbyItem? { words.near.first }
    private var rows: [ForestWalkActivityAttributes.NearbyItem] {
        Array(words.near.dropFirst()) + (words.walk.map { [$0] } ?? [])
    }

    var body: some View {
        Group {
            if let story = words.story {
                ViewThatFits(in: .vertical) {
                    layout(gap: Space.s2, rows: rows, story: story, lines: 2)
                    layout(gap: Space.s1, rows: rows, story: story, lines: 2)
                    layout(gap: Space.s1, rows: [], story: story, lines: 2)
                    layout(gap: Space.s1, rows: [], story: story, lines: 1)
                    layout(gap: Space.s3, rows: rows)
                    layout(gap: Space.s2, rows: rows)
                    layout(gap: Space.s1, rows: rows)
                }
            } else {
                ViewThatFits(in: .vertical) {
                    layout(gap: Space.s3, rows: rows)
                    layout(gap: Space.s2, rows: rows)
                    layout(gap: Space.s1, rows: rows)
                }
            }
        }
        .dynamicTypeSize(...(rows.isEmpty ? DynamicTypeSize.xLarge : .large))
    }

    private func layout(gap: CGFloat, rows: [ForestWalkActivityAttributes.NearbyItem], story: String? = nil, lines: Int = 0) -> some View {
        // A story or a button needs the height: the heading then takes only its caption line.
        // The link is drawn only with its URL, so a title without one does not make the card compact.
        let compact = words.story != nil || (words.linkTitle != nil && state.linkURL != nil)
        return VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: Space.s2) {
                if let icon = state.townIcon {
                    Picture(path: "icons/\(icon).png", points: compact ? 16 : 22).frame(width: compact ? 16 : 20, height: compact ? 16 : 22)
                }
                Text(state.title).font(Fonts.heading(compact ? 12 : 16)).foregroundStyle(Theme.ink)
                    .lineLimit(1).minimumScaleFactor(0.8)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: 0)
                if let trailing = state.trailing { Text(trailing).lineLimit(1) }
                // No height of its own: the card must stay within 160 pt.
                FiltersLink(font: Fonts.small)
                StopNearby()
            }
            .font(.caption)
            .foregroundStyle(Theme.muted)
            if let icons = words.empty {
                empty(icons).padding(.top, Space.s1)
            } else {
                hero.padding(.top, story != nil || gap == Space.s1 ? Space.s1 : Space.s2)
            }
            if let story = story {
                Text(story).font(.caption).foregroundStyle(Theme.ink)
                    .lineLimit(lines).fixedSize(horizontal: false, vertical: true)
                    .padding(.top, Space.s1)
            }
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
        // A story needs the card's margins as well.
        .padding(.top, story == nil && gap != Space.s1 ? Space.s3 : Space.s2)
        .padding(.bottom, !rows.isEmpty ? Space.s1 : story == nil ? Space.s3 : Space.s2)
    }

    /// Nothing within reach: the pictures of the filters that are on, over the line naming them.
    private func empty(_ icons: [String]) -> some View {
        VStack(spacing: Space.s1) {
            HStack(spacing: Space.s4) {
                ForEach(Array(icons.enumerated()), id: \.offset) { _, icon in
                    Picture(path: "icons/\(icon).png", points: 28).frame(width: 28, height: 28)
                }
            }
            Text(words.headline).font(Fonts.heading(18)).foregroundStyle(Theme.ink)
                .lineLimit(1).minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .combine)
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
            if closest?.coins != nil { CoinChip(coins: closest?.shownCoins, asset: "Coin") }
        }
        .accessibilityElement(children: .combine)
    }

    private func row(_ item: ForestWalkActivityAttributes.NearbyItem) -> some View {
        HStack(spacing: Space.s3) {
            picture(item, side: 20).frame(width: 20, height: 20)
            Text(name(item)).fontWeight(.semibold).foregroundStyle(Theme.ink).lineLimit(1).minimumScaleFactor(0.85)
            Spacer(minLength: 0)
            walk(Format.walkingTime(Double(item.metres))).foregroundStyle(Theme.muted)
            if item.coins != nil { CoinChip(coins: item.shownCoins, asset: "Coin") }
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

    private func verify(_ fallback: String, _ url: URL) -> some View {
        VerifyCapsule(coins: closest?.shownCoins, fallback: fallback, url: url, tree: state.verifyKey)
    }
}

/// Within 10 m of a tree: a button that verifies it there and then, else a link that opens the app at it.
private struct VerifyCapsule: View {
    let coins: Int?
    let fallback: String
    let url: URL
    /// The tree's `#tree=` key; nil for the plain link.
    let tree: String?

    var body: some View {
        // With no number to give it says "a coin", which is what the link's own words say.
        let title = coins.map { $0 == 1 ? "Verify the tree to earn a coin" : "Verify the tree to earn \($0) coins" } ?? fallback
        let capsule = Text(title).font(.subheadline.weight(.bold)).foregroundStyle(Theme.rewardInk)
            .lineLimit(1).minimumScaleFactor(0.7)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, Space.s3)
            .padding(.vertical, Space.s2)
            .background(Capsule().fill(Theme.rewardTint))
            .overlay(Capsule().strokeBorder(Theme.amberLine, lineWidth: 1.5))
        if #available(iOS 17.0, *), let tree = tree {
            Button(intent: ForestVerifyTreeIntent(tree: tree)) { capsule }
                .buttonStyle(.plain)
                .padding(.top, Space.s2)
        } else {
            Link(destination: url) { capsule }
                .padding(.top, Space.s2)
        }
    }
}

/// The closest other find, on one line: its picture, name, coin chip and distance.
private struct AlsoNearRow: View {
    let item: ForestWalkActivityAttributes.NearbyItem
    var prefix = ""

    var body: some View {
        HStack(spacing: Space.s3) {
            picture.frame(width: 20, height: 20)
            Text(prefix + (item.tag.map { "\(item.name), tag \($0)" } ?? item.name))
                .fontWeight(.semibold).foregroundStyle(Theme.ink).lineLimit(1).minimumScaleFactor(0.85)
            Spacer(minLength: 0)
            if item.coins != nil { CoinChip(coins: item.shownCoins, asset: "Coin") }
            Text(Format.distance(Double(item.metres))).foregroundStyle(Theme.muted).lineLimit(1).fixedSize()
        }
        .font(Fonts.detail)
        .accessibilityElement(children: .combine)
    }

    private var picture: Picture {
        if let icon = item.icon { return Picture(path: "icons/\(icon).png", points: 20) }
        return Picture(asset: "Tree")
    }
}

/// A picked place: "Heading to" and Stop, the place with how far it is and whether that is getting closer, then one other
/// find. Within 10 m: Done, and at a tree that pays, the Verify button. Kept within 160 pt: the "also near" row gives way first.
private struct DestinationCard: View {
    let state: ForestWalkActivityAttributes.ContentState
    let words: Words

    private var place: ForestWalkActivityAttributes.NearbyItem? { state.near?.first }

    var body: some View {
        ViewThatFits(in: .vertical) {
            layout(gap: Space.s2, also: words.also)
            layout(gap: Space.s1, also: words.also)
            layout(gap: Space.s2, also: nil)
            layout(gap: Space.s1, also: nil)
        }
        .dynamicTypeSize(...DynamicTypeSize.large)
    }

    private func layout(gap: CGFloat, also: ForestWalkActivityAttributes.NearbyItem?) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(state.title).font(.subheadline).foregroundStyle(Theme.muted).lineLimit(1)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: 0)
                StopDestination(title: state.pill ?? "Stop")
            }
            HStack(spacing: Space.s3) {
                picture.frame(width: 36, height: 40)
                VStack(alignment: .leading, spacing: 0) {
                    Text(words.headline).font(Fonts.heading(18)).foregroundStyle(Theme.ink)
                        .lineLimit(1).minimumScaleFactor(0.7)
                    detail
                }
                Spacer(minLength: 0)
            }
            .padding(.top, gap)
            .accessibilityElement(children: .combine)
            if let title = words.linkTitle, let url = state.linkURL {
                VerifyCapsule(coins: place?.shownCoins, fallback: title, url: url, tree: state.verifyKey)
            }
            if let item = also {
                Text("ALSO NEAR").font(.caption2.weight(.semibold)).foregroundStyle(Theme.muted)
                    .padding(.top, gap)
                Hairline()
                AlsoNearRow(item: item).padding(.top, gap)
            }
        }
        .padding(.horizontal, Space.s4)
        .padding(.vertical, gap == Space.s1 ? Space.s2 : Space.s3)
    }

    /// "420 m · 5 min" with the walking figure and Warmer or Colder; once there, what to look for.
    private var detail: some View {
        HStack(spacing: Space.s2) {
            if let item = place, !item.here, words.distance != nil {
                let metres = Double(item.metres)
                HStack(spacing: Space.s1) {
                    Walker(asset: "Walker")
                    Text("\(Format.distance(metres)) · \(Format.walkingTime(metres))").lineLimit(1)
                }
                .font(Fonts.strong).foregroundStyle(Theme.forestInk)
                if let trend = state.glance?.trend {
                    Text(trend == .warmer ? "Warmer" : "Colder").font(Fonts.strong)
                        .foregroundStyle(trend == .warmer ? Theme.rewardInk : Theme.ink)
                        .padding(.horizontal, Space.s2)
                        .background(Capsule().fill(trend == .warmer ? Theme.rewardTint : Theme.accentSoft))
                }
            } else {
                Text(words.detail).font(Fonts.strong).foregroundStyle(Theme.forestInk)
                    .lineLimit(1).minimumScaleFactor(0.7)
                if place?.coins != nil, place?.here == true { CoinChip(coins: place?.shownCoins, asset: "Coin") }
            }
        }
    }

    private var picture: Picture {
        let grey = words.distance == nil && state.verified != true
        if let icon = place?.icon { return Picture(path: "icons/\(icon).png", points: 40, grey: grey) }
        return Picture(asset: "Tree", grey: grey)
    }
}

/// "Stop" on the nearby card: opens the app, which switches the card off (as its Settings switch does).
private struct StopNearby: View {
    var body: some View {
        if let url = URL(string: "eppingforestfinds://end-nearby") {
            HeaderPill(title: "Stop", url: url)
        }
    }
}

/// "Stop" or "Done" on a picked place's card: opens the app, which leaves the place (as "End walk" does its walk).
private struct StopDestination: View {
    let title: String

    var body: some View {
        if let url = URL(string: "eppingforestfinds://end-destination") {
            HeaderPill(title: title, url: url)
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
