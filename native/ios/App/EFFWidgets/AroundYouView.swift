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
                case .systemSmall: SmallView(small: model.small)
                case .systemMedium: MediumView(medium: model.medium)
                case .accessoryRectangular: LockScreenView(lock: model.lockScreen)
                default: LargeView(large: model.large)
                }
            }
            // Small and lock screen widgets have this one link; elsewhere it covers the space between links.
            .widgetURL(link(model.url))
        } else {
            VStack(spacing: Space.s1) {
                Text("Around you").font(Fonts.heading(16))
                Text("Open Epping Forest Finds").font(Fonts.small)
            }
            .widgetURL(link(AroundYou.url("/nearby")))
        }
    }
}

struct LargeView: View {
    let large: AroundYouModel.Large

    var body: some View {
        // The first of these that fits.
        ViewThatFits(in: .vertical) {
            layout(gap: Space.s3, stops: true, extras: true, card: true)
            layout(gap: Space.s2, stops: true, extras: true, card: true)
            layout(gap: Space.s2, stops: false, extras: true, card: true)
            layout(gap: Space.s2, stops: false, extras: false, card: true)
            layout(gap: Space.s1, stops: false, extras: false, card: false)
        }
        .padding(Space.s4)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }

    /// Header, card (when first), rows, card, walk, badges.
    private func layout(gap: CGFloat, stops: Bool, extras: Bool, card: Bool) -> some View {
        VStack(spacing: gap) {
            HStack(spacing: Space.s1) {
                HeaderView(header: large.header)
                FiltersLink(height: 44)
            }
            if large.cardFirst, card, let dashed = large.card { CardView(card: dashed) }
            if !large.rows.isEmpty {
                Hairline()
                ForEach(Array(large.rows.enumerated()), id: \.offset) { _, row in RowView(row: row) }
            }
            if !large.cardFirst, card, let dashed = large.card { CardView(card: dashed) }
            if extras {
                if let walk = large.walk { WalkCardView(walk: walk, showStops: stops) }
                if let badges = large.badges { BadgesView(badges: badges) }
            }
        }
    }
}

struct MediumView: View {
    let medium: AroundYouModel.Medium

    var body: some View {
        VStack(spacing: Space.s2) {
            if let walk = medium.walkRow {
                // The nearest match and the nearest walk.
                HStack(alignment: .firstTextBaseline, spacing: Space.s1) {
                    Link(destination: link(medium.header.url)) {
                        HStack(alignment: .firstTextBaseline, spacing: Space.s2) {
                            Text(medium.header.title)
                                .font(Fonts.heading(16))
                                .foregroundStyle(Theme.ink)
                                .lineLimit(1)
                                .minimumScaleFactor(0.8)
                            Spacer(minLength: 0)
                            if let label = medium.label { Text(label).font(Fonts.small).foregroundStyle(Theme.muted).lineLimit(1) }
                        }
                        .accessibilityElement(children: .combine)
                    }
                    FiltersLink()
                }
                Spacer(minLength: 0)
                if let row = medium.row {
                    Hairline()
                    LineRow(row: row)
                    Spacer(minLength: 0)
                }
                Hairline()
                LineRow(row: walk)
            } else {
                HStack(spacing: Space.s1) {
                    HeaderView(header: medium.header, compact: true)
                    FiltersLink(height: 44)
                }
                Spacer(minLength: 0)
                if let row = medium.row {
                    Hairline()
                    RowView(row: row)
                }
            }
        }
        .padding(.horizontal, Space.s4)
        .padding(.vertical, Space.s3)
    }
}

struct SmallView: View {
    let small: AroundYouModel.Small

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top) {
                Picture(path: small.icon).frame(width: 44, height: 48, alignment: .topLeading)
                Spacer(minLength: 0)
                if let stamp = small.stamp {
                    VisitStamp(stamp: stamp, diameter: 48)
                } else if let coins = small.coins {
                    CoinChip(coins: coins)
                }
            }
            Spacer(minLength: Space.s1)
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
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(Space.s4)
        .accessibilityElement(children: .combine)
    }
}

/// The lock screen rectangle. iOS tints it, so no colours of its own.
struct LockScreenView: View {
    let lock: AroundYouModel.LockScreen

    var body: some View {
        ZStack {
            AccessoryWidgetBackground().clipShape(RoundedRectangle(cornerRadius: Space.s3))
            VStack(alignment: .leading, spacing: 0) {
                Text(lock.caption).font(.caption2).lineLimit(1)
                Text(lock.headline)
                    .font(.headline)
                    .widgetAccentable()
                    .lineLimit(2)
                    .minimumScaleFactor(0.8)
                if let detail = lock.detail { Text(detail).font(.caption2).lineLimit(1) }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            .padding(.horizontal, Space.s2)
        }
        .accessibilityElement(children: .combine)
    }
}
