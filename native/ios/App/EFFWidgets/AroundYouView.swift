import SwiftUI
import WidgetKit

/// Draws the model for the size asked for. What is shown is the Core's decision; the only choice made
/// here is what to leave out when a smaller phone or larger text leaves no room.
struct AroundYouView: View {
    @Environment(\.widgetFamily) var family
    let entry: AroundYouEntry

    var body: some View {
        content
            // Widgets cannot scroll, so text stops growing where it would start to be cut off.
            .dynamicTypeSize(...DynamicTypeSize.xLarge)
            .containerBackground(for: .widget) {
                if family == .accessoryRectangular { Color.clear } else { Theme.panel }
            }
    }

    @ViewBuilder private var content: some View {
        if let model = entry.model {
            Group {
                switch family {
                case .systemSmall: SmallView(small: model.small, wallet: model.wallet)
                case .systemMedium: MediumView(medium: model.medium)
                case .accessoryRectangular: LockScreenView(lock: model.lockScreen)
                default: LargeView(large: model.large, wallet: model.wallet)
                }
            }
            // Small and lock screen widgets have this one link; elsewhere it covers the space between links.
            .widgetURL(link(model.url))
        } else {
            VStack(spacing: Space.s1) {
                Text("Nearby").font(Fonts.heading(16))
                Text("Open Epping Forest Finds").font(Fonts.small)
            }
            .widgetURL(link(AroundYou.url("/nearby")))
        }
    }
}

struct LargeView: View {
    let large: AroundYouModel.Large
    var wallet: AroundYouModel.Wallet? = nil

    var body: some View {
        // The first of these that fits.
        Group {
            if let guide = large.guide {
                ViewThatFits(in: .vertical) {
                    guided(guide, gap: Space.s2, rows: large.rows.count)
                    guided(guide, gap: Space.s1, rows: 2)
                    guided(guide, gap: Space.s1, rows: 0)
                }
            } else if large.compact {
                // Rows go first; the walk is the last thing to give way.
                ViewThatFits(in: .vertical) {
                    layout(gap: Space.s1, rows: 8, extras: true, card: true)
                    layout(gap: Space.s1, rows: 7, extras: true, card: true)
                    // Seven rows without the town badges strip, when the badges leave no room for seven.
                    layout(gap: Space.s1, rows: 7, badges: false, extras: true, card: true)
                    layout(gap: Space.s2, rows: 6, extras: true, card: true)
                    layout(gap: Space.s1, rows: 6, extras: true, card: true)
                    layout(gap: Space.s1, rows: 5, extras: true, card: true)
                    layout(gap: Space.s1, rows: 4, extras: true, card: true)
                    layout(gap: Space.s1, rows: 3, extras: true, card: true)
                    layout(gap: Space.s1, rows: 2, extras: true, card: true)
                    layout(gap: Space.s1, rows: 1, extras: true, card: true)
                    layout(gap: Space.s1, rows: 1, badges: false, extras: true, card: false)
                    layout(gap: Space.s1, rows: 0, badges: false, extras: true, card: false)
                    layout(gap: Space.s1, rows: 3, extras: false, card: false)
                }
            } else {
                ViewThatFits(in: .vertical) {
                    layout(gap: Space.s3, stops: true, extras: true, card: true)
                    layout(gap: Space.s2, stops: true, extras: true, card: true)
                    layout(gap: Space.s2, stops: false, extras: true, card: true)
                    layout(gap: Space.s2, badges: false, extras: true, card: true)
                    layout(gap: Space.s2, rows: 1, badges: false, extras: true, card: true)
                    layout(gap: Space.s1, rows: 1, badges: false, extras: true, card: false)
                    layout(gap: Space.s1, rows: 0, badges: false, extras: true, card: false)
                    layout(gap: Space.s1, extras: false, card: false)
                }
            }
        }
        .padding(Space.s4)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }

    /// Where to go, its button, then up to `rows` of what else is near.
    private func guided(_ guide: AroundYouModel.Guide, gap: CGFloat, rows: Int) -> some View {
        let near = Array(large.rows.prefix(rows))
        return VStack(spacing: gap) {
            GuideView(guide: guide)
            if !near.isEmpty {
                Hairline()
                Text("ALSO NEAR")
                    .font(Fonts.small.weight(.semibold))
                    .foregroundStyle(Theme.muted)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityAddTraits(.isHeader)
                LineRows(rows: near, gap: gap)
            }
        }
    }

    /// Header, card (when first), rows, card, walk, badges. One-line rows put the walk at the foot.
    private func layout(gap: CGFloat, stops: Bool = false, rows: Int = 6, badges: Bool = true, extras: Bool, card: Bool) -> some View {
        VStack(spacing: gap) {
            // The wallet sits level with the town badges; without a badges row it goes at the end of the header.
            let badgeWallet = badges && large.badges != nil
            // The filters icon sits on the list's heading when there is one to show, else at the end of the header.
            if large.listHeading == nil || large.rows.isEmpty || rows == 0 {
                HStack(spacing: Space.s1) {
                    HeaderView(header: large.header, compact: large.compact)
                    if let wallet = wallet, !badgeWallet { WalletLabel(wallet: wallet, levelSize: 36) }
                    FiltersLink(height: 44)
                }
            } else {
                HStack(spacing: Space.s1) {
                    HeaderView(header: large.header, compact: large.compact)
                    if let wallet = wallet, !badgeWallet { WalletLabel(wallet: wallet, levelSize: 36) }
                }
            }
            if large.cardFirst, card, let dashed = large.card { CardView(card: dashed) }
            if !large.rows.isEmpty && rows > 0 {
                Hairline()
                if let heading = large.listHeading { NearbyListHeading(title: heading) }
                if large.compact {
                    LineRows(rows: Array(large.rows.prefix(rows)), gap: gap)
                } else {
                    ForEach(Array(large.rows.prefix(rows).enumerated()), id: \.offset) { _, row in RowView(row: row) }
                }
            }
            if !large.cardFirst, card, let dashed = large.card { CardView(card: dashed) }
            if extras {
                if large.compact { Spacer(minLength: 0) }
                if let walk = large.walk { WalkCardView(walk: walk, showStops: stops) }
                if badges, let towns = large.badges { BadgesView(badges: towns, wallet: wallet) }
            }
            if let updated = large.header.asOf { UpdatedLine(text: updated) }
        }
    }
}

struct MediumView: View {
    let medium: AroundYouModel.Medium

    var body: some View {
        Group {
            if let guide = medium.guide {
                VStack(spacing: Space.s1) {
                    GuideView(guide: guide, compact: true)
                    if let row = medium.row {
                        Hairline()
                        LineRow(row: row)
                    }
                }
            } else if let time = medium.time {
                // The first of these that fits.
                ViewThatFits(in: .vertical) {
                    list(time: time, rows: medium.rows.count)
                    list(time: time, rows: 2)
                }
            } else {
                VStack(spacing: Space.s2) {
                    HStack(spacing: Space.s1) {
                        HeaderView(header: medium.header, compact: true)
                        FiltersLink(height: 44)
                    }
                    Spacer(minLength: 0)
                    if let row = medium.row {
                        Hairline()
                        RowView(row: row)
                    }
                    if let updated = medium.header.asOf { UpdatedLine(text: updated) }
                }
            }
        }
        .padding(.horizontal, Space.s4)
        .padding(.vertical, Space.s3)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }

    /// The town or arrival picture and name, with the time, then the rows.
    private func list(time: String, rows: Int) -> some View {
        VStack(spacing: Space.s1) {
            HStack(alignment: .firstTextBaseline, spacing: Space.s1) {
                Link(destination: link(medium.header.url)) {
                    HStack(alignment: .center, spacing: Space.s1) {
                        if medium.label != nil {
                            Picture(path: medium.header.icon).frame(width: 24, height: 24)
                        }
                        Text(medium.header.title)
                            .font(Fonts.heading(16))
                            .foregroundStyle(Theme.ink)
                            .lineLimit(1)
                            .minimumScaleFactor(0.8)
                        Text("· \(time)").font(Fonts.small).foregroundStyle(Theme.muted).fixedSize()
                        Spacer(minLength: 0)
                        if let label = medium.label { Text(label).font(Fonts.small).foregroundStyle(Theme.muted).lineLimit(1) }
                    }
                    .accessibilityElement(children: .combine)
                }
                FiltersLink()
            }
            Hairline()
            LineRows(rows: Array(medium.rows.prefix(rows)), gap: Space.s1)
        }
    }
}

struct SmallView: View {
    let small: AroundYouModel.Small
    var wallet: AroundYouModel.Wallet? = nil

    var body: some View {
        Group {
            if small.stamp != nil {
                // Let the visit stamp lead, but keep the full place name on smaller phones or with larger text.
                ViewThatFits {
                    layout(pictureSize: 48, stampSize: 64)
                    layout(pictureSize: 40, stampSize: 56)
                    layout(pictureSize: 36, stampSize: 48)
                }
            } else {
                layout(pictureSize: small.caption == nil ? 72 : small.caption == "You're at" ? 48 : 36, stampSize: 64)
            }
        }
        .padding(Space.s4)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .accessibilityElement(children: .combine)
    }

    private func layout(pictureSize: CGFloat, stampSize: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top, spacing: Space.s1) {
                Picture(path: small.icon)
                    .frame(width: pictureSize, height: pictureSize, alignment: .topLeading)
                Spacer(minLength: 0)
                // A visit stamp or coin chip takes this corner; the wallet is shown where neither is (the width is 138 pt).
                if let stamp = small.stamp {
                    VisitStamp(stamp: stamp, diameter: stampSize)
                } else if small.coin {
                    CoinChip()
                } else if let wallet = wallet {
                    WalletLabel(wallet: wallet, levelSize: 48, stacked: true, withCount: false)
                }
            }
            Spacer(minLength: Space.s1)
            if let caption = small.caption {
                Text(caption).font(Fonts.small).foregroundStyle(Theme.muted).lineLimit(1).minimumScaleFactor(0.8)
            }
            Text(small.title)
                .font(Fonts.heading(15, relativeTo: .subheadline))
                .foregroundStyle(Theme.ink)
                .lineLimit(2)
                .minimumScaleFactor(0.8)
            if let subtitle = small.subtitle {
                HStack(spacing: Space.s1) {
                    Text(subtitle)
                        .font(Fonts.small)
                        .foregroundStyle(Theme.muted)
                        .lineLimit(2)
                        .minimumScaleFactor(0.8)
                    if small.walker { Walker() }
                }
            }
            if let wallet = wallet { WalletCount(wallet: wallet) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

/// The lock screen rectangle. iOS tints it, so no colours of its own.
struct LockScreenView: View {
    let lock: AroundYouModel.LockScreen

    var body: some View {
        ZStack {
            AccessoryWidgetBackground().clipShape(RoundedRectangle(cornerRadius: Space.s3))
            HStack(spacing: Space.s1) {
                if let icon = lock.icon {
                    Picture(path: icon).frame(width: 24, height: 24)
                }
                VStack(alignment: .leading, spacing: 0) {
                    Text(lock.caption).font(.caption2).lineLimit(1)
                    Text(lock.headline)
                        .font(.headline)
                        .widgetAccentable()
                        .lineLimit(2)
                        .minimumScaleFactor(0.8)
                    if let detail = lock.detail { Text(detail).font(.caption2).lineLimit(1) }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            .padding(.horizontal, Space.s2)
        }
        .accessibilityElement(children: .combine)
    }
}
