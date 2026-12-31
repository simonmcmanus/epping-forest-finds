import SwiftUI
import UIKit
import WidgetKit

/// Where a model link goes. The paths are already percent-encoded.
func link(_ url: String) -> URL {
    URL(string: url) ?? URL(string: AroundYou.url("/nearby"))!
}

/// A picture from the bundled data folder, by the model's relative path, or from the asset catalog by name. Decorative.
struct Picture: View {
    var path = ""
    /// The lock screen card draws from the catalog: iOS can refuse to start a Live Activity with oversized images.
    var asset: String? = nil
    /// Redraws a data picture no larger than this, for the same reason.
    var points: CGFloat? = nil
    var grey = false

    private var uiImage: UIImage? {
        if let asset = asset { return UIImage(named: asset) }
        let image = UIImage(contentsOfFile: AroundYouProvider.dataFolder.appendingPathComponent(path).path)
        guard let points = points, let full = image else { return image }
        let scale = min(1, points / max(full.size.width, full.size.height))
        let size = CGSize(width: full.size.width * scale, height: full.size.height * scale)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 3
        return UIGraphicsImageRenderer(size: size, format: format).image { _ in full.draw(in: CGRect(origin: .zero, size: size)) }
    }

    var body: some View {
        if let image = uiImage {
            fullColour(Image(uiImage: image).resizable())
                .aspectRatio(contentMode: .fit)
                .grayscale(grey ? 1 : 0)
                .opacity(grey ? 0.35 : 1)
                .accessibilityHidden(true)
        }
    }

    /// Without this a tinted Home Screen turns every picture into a white block.
    @ViewBuilder private func fullColour(_ image: Image) -> some View {
        if #available(iOS 18.0, *) {
            image.widgetAccentedRenderingMode(.fullColor)
        } else {
            image
        }
    }
}

/// The walking figure after a distance: the app's artwork, plain white on dark.
struct Walker: View {
    @Environment(\.colorScheme) var scheme
    @ScaledMetric(relativeTo: .footnote) var size: CGFloat = 16
    var asset: String? = nil

    private var uiImage: UIImage? {
        if let asset = asset { return UIImage(named: asset) }
        return UIImage(contentsOfFile: AroundYouProvider.dataFolder.appendingPathComponent("icons/walking-large.png").path)
    }

    var body: some View {
        if let image = uiImage {
            Image(uiImage: image)
                .renderingMode(scheme == .dark ? .template : .original)
                .resizable()
                .aspectRatio(contentMode: .fit)
                .foregroundStyle(Theme.ink)
                .frame(width: size, height: size)
                .accessibilityHidden(true)
        }
    }
}

struct Chevron: View {
    var body: some View {
        Image(systemName: "chevron.right")
            .font(Fonts.rowTitle)
            .foregroundStyle(Theme.muted)
            .accessibilityHidden(true)
    }
}

/// Opens the app's filters screen, from a header row: a glyph no taller than the text beside it, in a wider frame to tap.
/// The tap area reaches above and below the row into the spacing around it, so the row is no taller.
struct FiltersLink: View {
    var font = Fonts.rowTitle
    var height: CGFloat? = nil

    var body: some View {
        Link(destination: link(AroundYou.filtersURL)) {
            Image(systemName: "line.3.horizontal.decrease")
                .font(font)
                .foregroundStyle(Theme.forestInk)
                .frame(width: 32, height: height)
                .padding(.vertical, Space.s3)
                .contentShape(Rectangle())
        }
        .padding(.vertical, -Space.s3)
        .accessibilityLabel("Filters")
    }
}

struct Hairline: View {
    var body: some View {
        Rectangle().fill(Theme.line).frame(height: 1).accessibilityHidden(true)
    }
}

/// The coin chip: the coin, then "+N" where the amount is known.
struct CoinChip: View {
    @Environment(\.widgetRenderingMode) var mode
    @ScaledMetric(relativeTo: .footnote) var size: CGFloat = 14
    var coins: Int? = nil
    var asset: String? = nil

    var body: some View {
        HStack(spacing: Space.s1) {
            Picture(path: "icons/coin.png", asset: asset).frame(width: size, height: size)
            if let coins = coins { Text("+\(coins)").font(Fonts.strong).foregroundStyle(Theme.rewardInk) }
        }
        .padding(.horizontal, Space.s2)
        .background(RoundedRectangle(cornerRadius: Space.s2).fill(mode == .fullColor ? Theme.rewardTint : .clear))
        .overlay(RoundedRectangle(cornerRadius: Space.s2).strokeBorder(Theme.amberLine.opacity(0.6), lineWidth: 1))
        .fixedSize()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(coins.map { $0 == 1 ? "plus 1 coin" : "plus \($0) coins" } ?? "earns a coin")
    }
}

/// A capsule that opens a link. On a tinted Home Screen it is outlined, so its words stay readable.
struct PillLink: View {
    enum Style { case solid, outline, verify }

    @Environment(\.widgetRenderingMode) var mode
    let button: AroundYouModel.Button
    var style: Style = .solid
    /// As wide as there is room for.
    var wide = false

    var body: some View {
        let filled = style == .solid && mode == .fullColor
        let green = style == .outline && mode == .fullColor ? Theme.forestInk : Theme.ink
        let ink = style == .verify ? Theme.rewardInk : filled ? Theme.onForest : green
        let edge = style == .verify ? Theme.amberLine : filled ? Color.clear : green
        Link(destination: link(button.url)) {
            Text(button.title)
                .font(Fonts.strong)
                .foregroundStyle(ink)
                .lineLimit(1)
                .padding(.horizontal, Space.s4)
                .padding(.vertical, wide ? Space.s2 : Space.s1)
                .frame(maxWidth: wide ? .infinity : nil)
                .background(Capsule().fill(filled ? Theme.forestInk : .clear))
                .overlay(Capsule().strokeBorder(edge, lineWidth: 1.5))
                .fixedSize(horizontal: !wide, vertical: true)
        }
    }
}

/// The visit stamp: "3" over "VISITS", slightly askew.
struct VisitStamp: View {
    let stamp: AroundYouModel.Stamp
    var diameter: CGFloat = 52

    var body: some View {
        VStack(spacing: 0) {
            Text(stamp.count).font(Fonts.heading(diameter / 3))
            Text(stamp.label).font(.system(size: diameter / 6, weight: .bold))
        }
        .lineLimit(1)
        .minimumScaleFactor(0.5)
        .rotationEffect(.degrees(-8))
        .foregroundStyle(Theme.forestInk)
        .frame(width: diameter, height: diameter)
        .overlay(Circle().strokeBorder(Theme.forestInk, lineWidth: 2))
        .widgetAccentable()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(stamp.count) \(stamp.label.lowercased())")
    }
}

/// The reader's coins (the coin picture and the count) and their level's coin picture, the size of a town badge.
/// Stacked on the small widget's right; beside the town badges on the large one, with the level's name under the coin.
/// The name is read aloud with the rest.
struct WalletLabel: View {
    let wallet: AroundYouModel.Wallet
    var levelSize: CGFloat = 44
    var stacked = false
    /// Shows the level's name under its coin (the town badge row).
    var named = false
    /// The coin count sits under the level in the stacked corner; the small widget puts it on its bottom row instead.
    var withCount = true

    var body: some View {
        let count = HStack(spacing: Space.s1) {
            Picture(path: "icons/coin.png").frame(width: 16, height: 16)
            Text("\(wallet.coins)").font(Fonts.strong).foregroundStyle(Theme.forestInk)
        }
        let level = wallet.levelIcon.map { icon in Picture(path: icon).frame(width: levelSize, height: levelSize) }
        let levelName = Text(wallet.level)
            .font(Fonts.small)
            .foregroundStyle(Theme.muted)
            .lineLimit(1)
            .minimumScaleFactor(0.6)
            .frame(maxWidth: 88)
        // Tapping the level or the coins opens the community screen.
        Link(destination: link(AroundYou.url("/community"))) {
            Group {
                if stacked {
                    VStack(alignment: .trailing, spacing: Space.s1) {
                        level
                        if withCount { count }
                    }
                } else if named {
                    HStack(alignment: .center, spacing: Space.s2) {
                        count
                        VStack(spacing: 0) {
                            level
                            levelName
                        }
                    }
                } else {
                    HStack(spacing: Space.s2) {
                        count
                        level
                    }
                }
            }
            .fixedSize()
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(wallet.level), \(wallet.coins) \(wallet.coins == 1 ? "coin" : "coins")")
        }
    }
}

/// The coin count on its own, for the small widget's bottom row. Tapping it opens the community screen.
struct WalletCount: View {
    let wallet: AroundYouModel.Wallet

    var body: some View {
        Link(destination: link(AroundYou.url("/community"))) {
            HStack(spacing: Space.s1) {
                Picture(path: "icons/coin.png").frame(width: 16, height: 16)
                Text("\(wallet.coins)").font(Fonts.strong).foregroundStyle(Theme.forestInk)
            }
            .fixedSize()
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(wallet.coins) \(wallet.coins == 1 ? "coin" : "coins")")
        }
    }
}

/// The nearby list's header: its title, with the filters link on the same line.
struct NearbyListHeading: View {
    var title = "Nearby"

    var body: some View {
        HStack(spacing: Space.s1) {
            Text(title)
                .font(Fonts.heading(16))
                .foregroundStyle(Theme.ink)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 0)
            FiltersLink(height: 44)
        }
    }
}

/// The "Last updated" line at the foot of a widget: when the reader's position was last known.
struct UpdatedLine: View {
    let text: String

    var body: some View {
        Text(text)
            .font(Fonts.small)
            .foregroundStyle(Theme.muted)
            .lineLimit(1)
            .minimumScaleFactor(0.8)
    }
}

struct HeaderView: View {
    let header: AroundYouModel.Header
    var compact = false

    var body: some View {
        Link(destination: link(header.url)) {
            HStack(spacing: compact ? Space.s2 : Space.s3) {
                Picture(path: header.icon).frame(width: compact ? 36 : 48, height: compact ? 44 : 56)
                VStack(alignment: .leading, spacing: 0) {
                    Text(header.title)
                        .font(Fonts.heading(compact ? 16 : 19))
                        .foregroundStyle(Theme.ink)
                        .lineLimit(2)
                        .minimumScaleFactor(0.8)
                    if let subtitle = header.subtitle {
                        Text(subtitle)
                            .font(header.subtitleStrong ? Fonts.strong : Fonts.detail)
                            .foregroundStyle(header.subtitleStrong ? Theme.forestInk : Theme.muted)
                            .lineLimit(compact ? 1 : 2)
                    }
                }
                Spacer(minLength: 0)
                if let stamp = header.stamp {
                    VisitStamp(stamp: stamp, diameter: compact ? 40 : 52)
                } else if header.chevron {
                    Chevron()
                }
            }
            .accessibilityElement(children: .combine)
        }
    }
}

struct RowView: View {
    @ScaledMetric(relativeTo: .subheadline) var iconSize: CGFloat = 30
    let row: AroundYouModel.Row

    var body: some View {
        HStack(spacing: Space.s2) {
            Link(destination: link(row.url)) {
                HStack(spacing: Space.s3) {
                    Picture(path: row.icon).frame(width: iconSize, height: iconSize)
                    VStack(alignment: .leading, spacing: 0) {
                        Text(row.title)
                            .font(Fonts.rowTitle)
                            .foregroundStyle(Theme.ink)
                            .lineLimit(1)
                            .minimumScaleFactor(0.85)
                        HStack(spacing: Space.s1) {
                            // A story is shown whole; a distance stays on one line.
                            Text(row.detail)
                                .font(Fonts.detail)
                                .foregroundStyle(Theme.muted)
                                .lineLimit(row.walker ? 1 : row.whole ? nil : 2)
                                .fixedSize(horizontal: false, vertical: row.whole)
                                .accessibilityLabel(row.walker ? "\(row.detail) walk" : row.detail)
                            if row.walker { Walker() }
                            if row.coin { CoinChip().padding(.leading, Space.s1) }
                        }
                    }
                    Spacer(minLength: 0)
                    if row.button == nil { Chevron() }
                }
                .accessibilityElement(children: .combine)
            }
            if let button = row.button { PillLink(button: button, style: .verify) }
        }
    }
}

/// A row on one line: picture, name, walking time, then its coin chip or Verify.
struct LineRow: View {
    @ScaledMetric(relativeTo: .subheadline) var iconSize: CGFloat = 24
    let row: AroundYouModel.Row

    var body: some View {
        HStack(spacing: Space.s2) {
            Link(destination: link(row.url)) {
                HStack(spacing: Space.s2) {
                    Picture(path: row.icon).frame(width: iconSize, height: iconSize)
                    Text(row.title)
                        .font(Fonts.rowTitle)
                        .foregroundStyle(Theme.ink)
                        .lineLimit(1)
                        .minimumScaleFactor(0.85)
                    Spacer(minLength: 0)
                    HStack(spacing: Space.s1) {
                        Text(row.detail)
                            .font(Fonts.detail)
                            .foregroundStyle(Theme.muted)
                            .lineLimit(1)
                            .accessibilityLabel(row.walker ? "\(row.detail) walk" : row.detail)
                        if row.walker { Walker() }
                    }
                    .fixedSize()
                    if row.coin, row.button == nil { CoinChip() }
                }
                .accessibilityElement(children: .combine)
            }
            if let button = row.button { PillLink(button: button, style: .verify) }
        }
    }
}

/// One-line rows with a hairline between each.
struct LineRows: View {
    let rows: [AroundYouModel.Row]
    let gap: CGFloat

    var body: some View {
        VStack(spacing: gap) {
            ForEach(Array(rows.enumerated()), id: \.offset) { index, row in
                if index > 0 { Hairline() }
                LineRow(row: row)
            }
        }
    }
}

/// Where to go: what this is and when it was measured, the place big with its distance, then progress and a button.
struct GuideView: View {
    @Environment(\.widgetRenderingMode) var mode
    let guide: AroundYouModel.Guide
    var compact = false

    var body: some View {
        VStack(spacing: compact ? Space.s1 : Space.s2) {
            Link(destination: link(guide.url)) {
                VStack(spacing: compact ? Space.s1 : Space.s2) {
                    HStack(spacing: Space.s1) {
                        Text(guide.caption).lineLimit(1)
                        Text("· \(guide.suffix)").fixedSize()
                        Spacer(minLength: 0)
                    }
                    .font(Fonts.small)
                    .foregroundStyle(Theme.muted)
                    HStack(spacing: compact ? Space.s2 : Space.s3) {
                        Picture(path: guide.icon).frame(width: compact ? 36 : 56, height: compact ? 36 : 56)
                        VStack(alignment: .leading, spacing: 0) {
                            Text(guide.name)
                                .font(Fonts.heading(compact ? 17 : 20))
                                .foregroundStyle(Theme.ink)
                                .lineLimit(compact ? 1 : 2)
                                .minimumScaleFactor(0.75)
                            HStack(spacing: Space.s1) {
                                Text(guide.detail)
                                    .font(Fonts.strong)
                                    .foregroundStyle(Theme.forestInk)
                                    .lineLimit(1)
                                    .minimumScaleFactor(0.8)
                                if guide.walker { Walker() }
                            }
                        }
                        Spacer(minLength: 0)
                    }
                    if let progress = guide.progress { segments(progress) }
                }
                .accessibilityElement(children: .combine)
            }
            if let button = guide.button {
                PillLink(button: button, style: guide.solid ? .solid : .outline, wide: true)
            }
        }
    }

    private func segments(_ progress: [AroundYouModel.Progress]) -> some View {
        HStack(spacing: Space.s1) {
            ForEach(Array(progress.enumerated()), id: \.offset) { _, step in
                // A tinted Home Screen draws every colour alike: there the stops to come are faint.
                Capsule()
                    .fill(step == .done ? Theme.forestInk : step == .next ? Theme.amberLine : Theme.line)
                    .opacity(mode != .fullColor && step == .todo ? 0.3 : 1)
                    .frame(height: Space.s1)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(progress.filter { $0 == .done }.count) of \(progress.count) stops reached")
    }
}

/// The dashed card.
struct CardView: View {
    let card: AroundYouModel.Card

    var body: some View {
        VStack(spacing: Space.s1) {
            Text(card.title).font(Fonts.rowTitle).foregroundStyle(Theme.ink)
            Text(card.text)
                .font(Fonts.detail)
                .foregroundStyle(Theme.muted)
                .multilineTextAlignment(.center)
                .lineLimit(3)
            if let button = card.button { PillLink(button: button) }
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, Space.s3)
        .padding(.vertical, Space.s2)
        .overlay(RoundedRectangle(cornerRadius: Space.s4)
            .strokeBorder(Theme.line, style: StrokeStyle(lineWidth: 1, dash: [4, 4])))
        .accessibilityElement(children: .contain)
    }
}

struct WalkCardView: View {
    let walk: AroundYouModel.WalkCard
    var showStops = true

    var body: some View {
        VStack(spacing: Space.s2) {
            HStack(spacing: Space.s2) {
                Link(destination: link(walk.url)) {
                    HStack(spacing: Space.s2) {
                        if let badge = walk.badge { Picture(path: badge).frame(width: 36, height: 40) }
                        VStack(alignment: .leading, spacing: 0) {
                            Text(walk.title)
                                .font(Fonts.heading(15, relativeTo: .subheadline))
                                .foregroundStyle(Theme.ink)
                                .lineLimit(2)
                                .minimumScaleFactor(0.8)
                            HStack(spacing: Space.s1) {
                                Text(walk.detail)
                                    .font(Fonts.detail)
                                    .foregroundStyle(Theme.muted)
                                    .lineLimit(1)
                                    .minimumScaleFactor(0.8)
                                if walk.walker { Walker() }
                                if let coins = walk.coins { CoinChip(coins: coins).padding(.leading, Space.s1) }
                            }
                        }
                        Spacer(minLength: 0)
                    }
                    .accessibilityElement(children: .combine)
                }
                PillLink(button: walk.button)
            }
            if showStops && !walk.stops.isEmpty {
                Link(destination: link(walk.url)) { StopsView(stops: walk.stops) }
            }
        }
        .padding(Space.s3)
        .background(RoundedRectangle(cornerRadius: Space.s4).fill(Theme.walkCard).widgetAccentedFill())
    }
}

private extension View {
    /// A tinted Home Screen draws fills white: keep this one faint so the words on it can be read.
    func widgetAccentedFill() -> some View { modifier(AccentedFill()) }
}

private struct AccentedFill: ViewModifier {
    @Environment(\.widgetRenderingMode) var mode

    func body(content: Content) -> some View {
        content.opacity(mode == .fullColor ? 1 : 0.15)
    }
}

/// Numbered dots joined by a dotted line, each over its stop's name.
struct StopsView: View {
    @Environment(\.widgetRenderingMode) var mode
    let stops: [AroundYouModel.Stop]
    let dot: CGFloat = 18

    var body: some View {
        HStack(alignment: .top, spacing: Space.s1) {
            ForEach(Array(stops.enumerated()), id: \.offset) { _, stop in
                VStack(spacing: Space.s1) {
                    Text(stop.mark)
                        .font(.system(size: 11, weight: .bold))
                        .foregroundStyle(mode == .fullColor ? Theme.onForest : Theme.ink)
                        .frame(width: dot, height: dot)
                        .background(Circle().fill(mode == .fullColor ? Theme.forestInk : .clear))
                        .overlay(Circle().strokeBorder(Theme.forestInk, lineWidth: 1))
                    Text(stop.name)
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(Theme.ink)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                }
                .frame(maxWidth: .infinity)
            }
        }
        .background(alignment: .top) {
            // From the first dot's centre to the last's.
            GeometryReader { space in
                let column = space.size.width / CGFloat(max(stops.count, 1))
                Path { path in
                    path.move(to: CGPoint(x: column / 2 + dot / 2, y: dot / 2))
                    path.addLine(to: CGPoint(x: max(space.size.width - column / 2 - dot / 2, column / 2 + dot / 2), y: dot / 2))
                }
                .stroke(Theme.forestInk, style: StrokeStyle(lineWidth: 2, lineCap: .round, dash: [0.1, 5]))
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Stops: " + stops.map { "\($0.reached ? "reached" : $0.mark), \($0.name)" }.joined(separator: "; "))
    }
}

/// The town badges, visited first, and how many of them. The reader's wallet sits at the end of the row, level with them.
struct BadgesView: View {
    @Environment(\.widgetRenderingMode) var mode
    let badges: AroundYouModel.Badges
    var wallet: AroundYouModel.Wallet? = nil

    var body: some View {
        HStack(spacing: Space.s1) {
            ForEach(Array(badges.towns.enumerated()), id: \.offset) { _, town in
                Picture(path: town.icon, grey: !town.visited).frame(maxWidth: .infinity, maxHeight: 44)
            }
            VStack(alignment: .leading, spacing: 0) {
                Text(badges.count)
                Text(badges.caption)
            }
            .font(Fonts.small)
            .foregroundStyle(Theme.muted)
            .fixedSize()
            if let wallet = wallet { WalletLabel(wallet: wallet, levelSize: 44, named: true) }
        }
        .padding(Space.s2)
        .background(RoundedRectangle(cornerRadius: Space.s4).fill(Theme.accentSoft.opacity(mode == .fullColor ? 1 : 0.15)))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
    }

    private var label: String {
        let visited = badges.towns.filter { $0.visited }.map { $0.name }.joined(separator: ", ")
        return "\(badges.count) \(badges.caption) visited" + (visited.isEmpty ? "" : ": \(visited)")
    }
}
