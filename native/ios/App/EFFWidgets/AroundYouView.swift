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
                case .systemSmall: SmallView(small: model.small, signedIn: model.signedIn, wallet: model.wallet, coinSweep: entry.coinSweep)
                case .systemMedium: MediumView(medium: model.medium, wallet: model.wallet)
                case .accessoryRectangular: LockScreenView(lock: model.lockScreen)
                default: LargeView(large: model.large, wallet: model.wallet)
                }
            }
            // The location or active journey remains the widget's default URL. The wallet's explicit
            // Community Link is used where the system supports multiple widget interaction targets.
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
            HStack(spacing: Space.s2) {
                GuideView(guide: guide, timeInFooter: true)
                if let wallet = wallet { WalletLevel(wallet: wallet, levelSize: 60, named: true) }
            }
            if !near.isEmpty {
                Hairline()
                Text("ALSO NEAR")
                    .font(Fonts.small.weight(.semibold))
                    .foregroundStyle(Theme.muted)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityAddTraits(.isHeader)
                LineRows(rows: near, gap: gap)
            }
            Spacer(minLength: 0)
            WidgetFooter(updated: large.header.asOf, wallet: wallet)
        }
    }

    /// Header, card (when first), rows, card, walk, badges. One-line rows put the walk at the foot.
    private func layout(gap: CGFloat, stops: Bool = false, rows: Int = 6, badges: Bool = true, extras: Bool, card: Bool) -> some View {
        VStack(spacing: gap) {
            // The wallet sits level with the town badges; without a badges row it goes at the end of the header.
            let badgeWallet = badges && extras && large.badges != nil
            // The filters icon sits on the list's heading when there is one to show, else at the end of the header.
            if large.listHeading == nil || large.rows.isEmpty || rows == 0 {
                HStack(spacing: Space.s1) {
                    HeaderView(header: large.header, compact: large.compact)
                    if let wallet = wallet, !badgeWallet { WalletLevel(wallet: wallet, levelSize: 60) }
                    FiltersLink(height: 44)
                }
            } else {
                HStack(spacing: Space.s1) {
                    HeaderView(header: large.header, compact: large.compact)
                    if let wallet = wallet, !badgeWallet { WalletLevel(wallet: wallet, levelSize: 60) }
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
            Spacer(minLength: 0)
            WidgetFooter(updated: large.header.asOf, wallet: wallet)
        }
    }
}

struct MediumView: View {
    let medium: AroundYouModel.Medium
    var wallet: AroundYouModel.Wallet? = nil

    var body: some View {
        Group {
            if let guide = medium.guide {
                ViewThatFits(in: .vertical) {
                    guided(guide, row: medium.row)
                    guided(guide, row: nil)
                }
            } else if let time = medium.time {
                ViewThatFits(in: .vertical) {
                    list(time: time, rows: medium.rows.count)
                    list(time: time, rows: 2)
                    list(time: time, rows: 1)
                    list(time: time, rows: 0)
                }
            } else {
                ViewThatFits(in: .vertical) {
                    layout(row: medium.row)
                    layout(row: nil)
                }
            }
        }
        .padding(.horizontal, Space.s4)
        .padding(.vertical, Space.s2)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }

    /// The large widget's header: place and level on one line. Medium has less height, not
    /// a separate full-height wallet column, so the Nearby list can use the whole width.
    private func header(filters: Bool) -> some View {
        HStack(spacing: Space.s1) {
            HeaderView(header: medium.header, compact: true)
            if let wallet = wallet { WalletLevel(wallet: wallet, levelSize: 48) }
            if filters { FiltersLink(height: 32) }
        }
    }

    private func guided(_ guide: AroundYouModel.Guide, row: AroundYouModel.Row?) -> some View {
        VStack(spacing: Space.s1) {
            HStack(spacing: Space.s2) {
                GuideView(guide: guide, compact: true, timeInFooter: true)
                if let wallet = wallet { WalletLevel(wallet: wallet, levelSize: 48, named: true) }
            }
            if let row = row {
                Hairline()
                Text("ALSO NEAR")
                    .font(Fonts.small.weight(.semibold))
                    .foregroundStyle(Theme.muted)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityAddTraits(.isHeader)
                LineRow(row: row)
            }
            Spacer(minLength: 0)
            WidgetFooter(updated: medium.header.asOf, wallet: wallet)
        }
    }

    private func layout(row: AroundYouModel.Row?) -> some View {
        VStack(spacing: Space.s1) {
            header(filters: true)
            if let row = row {
                Hairline()
                RowView(row: row)
            }
            Spacer(minLength: 0)
            WidgetFooter(updated: medium.header.asOf, wallet: wallet)
        }
    }

    /// Match the large widget's header, full-width Nearby list and shared footer, fitting
    /// fewer rows and a shorter filter control when the available height calls for it.
    private func list(time: String, rows: Int) -> some View {
        VStack(spacing: Space.s1) {
            header(filters: rows == 0 || medium.rows.isEmpty)
            if rows > 0 && !medium.rows.isEmpty {
                Hairline()
                NearbyListHeading(title: "Nearby", filterHeight: 28)
                LineRows(rows: Array(medium.rows.prefix(rows)), gap: Space.s1)
            }
            Spacer(minLength: 0)
            WidgetFooter(updated: medium.header.asOf ?? "Last updated \(time)", wallet: wallet)
        }
    }
}

struct SmallView: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.isLuminanceReduced) private var luminanceReduced
    @Environment(\.widgetRenderingMode) private var renderingMode
    let small: AroundYouModel.Small
    let signedIn: Bool
    var wallet: AroundYouModel.Wallet? = nil
    var coinSweep: WalletShimmerState.Sweep? = nil

    // A cached entry from an older build has no new presentation, so still provide its safe
    // location label and never show a level to a signed-out reader.
    private var hero: AroundYouModel.Small.Hero {
        small.hero ?? .init(icon: signedIn ? wallet?.levelIcon ?? "icons/coin.png" : (small.icon.hasPrefix("icons/town-") ? small.icon : "icons/tree.png"),
                            title: small.title, caption: small.caption, detail: small.subtitle)
    }

    var body: some View {
        VStack(spacing: Space.s1) {
            if signedIn {
                Link(destination: link(AroundYou.url("/community"))) {
                    artwork
                        .overlay(alignment: .topTrailing) {
                            if let wallet = wallet {
                                VStack(spacing: 1) {
                                    Text("\(wallet.coins)")
                                        .font(Fonts.strong)
                                        .foregroundStyle(Theme.forestInk)
                                        .lineLimit(1)
                                        .minimumScaleFactor(0.75)
                                    Picture(path: "icons/coin.png")
                                        .frame(width: 14, height: 14)
                                        .accessibilityHidden(true)
                                }
                                .padding(.horizontal, Space.s2)
                                .padding(.vertical, 2)
                                .background(Theme.panel, in: Capsule())
                            }
                        }
                }
                .accessibilityLabel(wallet.map {
                    "\($0.level), \($0.coins) \($0.coins == 1 ? "coin" : "coins")"
                } ?? "Coins")
            } else {
                artwork
            }
            VStack(spacing: 0) {
                if let caption = hero.caption {
                    Text(caption).font(Fonts.small).foregroundStyle(Theme.muted)
                        .lineLimit(1).minimumScaleFactor(0.8)
                }
                Text(hero.title)
                    .font(Fonts.heading(15, relativeTo: .subheadline))
                    .foregroundStyle(Theme.ink)
                    .lineLimit(2)
                    .minimumScaleFactor(0.75)
                if let detail = hero.detail {
                    Text(detail).font(Fonts.small).foregroundStyle(Theme.muted)
                        .lineLimit(2).minimumScaleFactor(0.75)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .layoutPriority(1)
            .multilineTextAlignment(.center)
            .accessibilityElement(children: .combine)
        }
        .padding(.horizontal, Space.s3)
        .padding(.vertical, Space.s2)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    /// The artwork uses all space that remains after the location text, rather than a fixed
    /// little corner. On smaller widgets or with larger text it gives way to that text.
    private var artwork: some View {
        Picture(path: hero.icon)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .overlay {
                if signedIn, wallet != nil, let sweep = coinSweep, !reduceMotion, !luminanceReduced, renderingMode == .fullColor {
                    CoinShimmer(path: hero.icon, sweep: sweep)
                        .id(sweep.identity)
                        .transition(.identity)
                        .accessibilityHidden(true)
                        .allowsHitTesting(false)
                }
            }
    }
}

/// A WidgetKit data-update animation, not a timer or an on-tap animation. Both resting positions leave
/// the highlight completely outside the artwork. The next natural timeline can move it through once.
private struct CoinShimmer: View {
    let path: String
    let sweep: WalletShimmerState.Sweep

    var body: some View {
        GeometryReader { proxy in
            let width = proxy.size.width
            let height = proxy.size.height
            let travel = width + height * 0.25
            LinearGradient(colors: [.clear, .white.opacity(0.55), .clear], startPoint: .leading, endPoint: .trailing)
                .frame(width: width * 0.32, height: height * 1.25)
                .rotationEffect(.degrees(18))
                .offset(x: sweep.right ? travel : -travel)
                .frame(width: width, height: height)
                .clipped()
                .mask { Picture(path: path).frame(maxWidth: .infinity, maxHeight: .infinity) }
                .animation(.easeInOut(duration: 1.1), value: sweep.right)
        }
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
