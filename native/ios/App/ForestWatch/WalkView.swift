import SwiftUI
import UIKit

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
    @Environment(\.dynamicTypeSize) private var typeSize
    /// The distance, which follows the text size setting as the rest of the text does.
    @ScaledMetric(relativeTo: .largeTitle) private var distanceSize: CGFloat = 38

    var body: some View {
        VStack(spacing: 4) {
            header
            content
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .padding(.horizontal, 8)
        .foregroundStyle(Palette.ink)
        .opacity(dimmed ? 0.75 : 1)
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
        if case .nearby = model.screen {
            heading("Near you")
        } else if case .destination = model.screen {
            heading("Heading to")
        } else if model.screen != .noWalk, let title = model.walk.snapshot?.title {
            VStack(alignment: .leading, spacing: 8) {
                Text(title)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Palette.muted)
                    .lineLimit(1)
                    .padding(.trailing, 48)
                    .accessibilityAddTraits(.isHeader)
                HStack(spacing: 4) {
                    ForEach(model.walk.stops.indices, id: \.self) { position in
                        progressBar(position)
                    }
                }
                .accessibilityElement()
                .accessibilityLabel("\(model.walk.reachedCount) of \(model.walk.stops.count) stops reached")
            }
        }
    }

    /// Told apart by shape as well as colour: reached is solid, next is taller, to come is an outline.
    @ViewBuilder private func progressBar(_ position: Int) -> some View {
        if model.walk.isReached(position) {
            Capsule().fill(Palette.verified).frame(height: 4)
        } else if position == model.walk.nextStop {
            Capsule().fill(Palette.cta).frame(height: 8)
        } else {
            Capsule().strokeBorder(Palette.muted, lineWidth: 1).frame(height: 4)
        }
    }

    private func heading(_ text: String) -> some View {
        Text(text)
            .font(.footnote.weight(.semibold))
            .foregroundStyle(Palette.muted)
            .lineLimit(1)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityAddTraits(.isHeader)
    }

    @ViewBuilder private var content: some View {
        switch model.screen {
        case .noWalk:
            scrolling {
                message(title: "No walk yet",
                        text: "Open a walk on your iPhone, or turn on Nearby on your lock screen") {
                    Image("Walking").resizable().scaledToFit().frame(width: 48, height: 48).accessibilityHidden(true)
                }
            }
        case .locationOff:
            locationOffNotice
        case .preciseLocationOff:
            preciseLocationOffNotice
        case let .nearby(screen):
            nearby(screen)
        case let .destination(place, screen):
            destination(place, screen)
        case .healthOff:
            scrolling {
                VStack(spacing: 8) {
                    name("Health access is off")
                    subtitle("The arrow will stop when your wrist is down. To change this, open Settings on your Watch, then Health, then Apps, and allow Epping Forest Finds.")
                    primaryButton("Continue") { model.dismissHealthNotice() }
                }
            }
        case let .finished(title, stops, story):
            scrolling {
                VStack(spacing: 4) {
                    message(title: "Walk finished", text: stops == 1 ? title : "\(title)\nAll \(stops) stops reached") {
                        tick
                    }
                    if let story = story { storyText(story) }
                }
            }
        case let .checkedIn(number, total, next, story):
            VStack(spacing: 4) {
                // The text scrolls; "Next stop" stays put below it.
                scrolling(alignment: .top) {
                    VStack(spacing: 4) {
                        tick
                        subtitle("Stop \(number) of \(total) reached")
                        if let story = story { storyText(story) }
                        subtitle("Next")
                        name(next)
                    }
                }
                // A new stop starts at the top.
                .id(number)
                primaryButton("Next stop") { model.showNextStop() }
            }
        case let .weakSignal(stop):
            endable { _ in
                message(title: stop, text: "Waiting for a clearer location fix") {
                    ProgressView().tint(Palette.cta)
                }
            }
        case let .arrived(number, stop):
            endable { _ in VStack(spacing: 4) {
                Text("\(number)")
                    .font(.system(size: 22, weight: .bold, design: .serif))
                    .frame(width: 42, height: 42)
                    .background(Circle().fill(Palette.treeFill))
                    .accessibilityLabel("Stop \(number)")
                name(stop)
                subtitle("You’ve arrived")
                if model.further { furtherLine }
                primaryButton("I’m here") { model.checkIn() }
            } }
        case let .following(metres, arrow, stop):
            endable { alsoNear in VStack(spacing: 4) {
                VStack(spacing: 4) {
                    pointer(arrow, height: alsoNear ? WalkView.compactArrow : WalkView.fullArrow)
                    distance(metres)
                    name(stop)
                    if model.further { furtherLine }
                }
                .modifier(OneSentence(label: Spoken.target(stop, icon: nil, metres: metres, arrow: arrow,
                                                           coins: nil, away: model.further)))
                Spacer(minLength: 0)
            } }
        }
    }

    private var furtherLine: some View {
        Text("Further away")
            .font(.footnote.weight(.bold))
            .foregroundStyle(Palette.cta)
    }

    private var locationOffNotice: some View {
        notice(title: "Location is off",
               text: "On your Watch, open Settings, then Privacy & Security, then Location Services, and allow Epping Forest Finds.")
    }

    private var preciseLocationOffNotice: some View {
        notice(title: "Precise location is off",
               text: "On your Watch, open Settings, then Privacy & Security, then Location Services, then Epping Forest Finds, and turn on Precise Location.")
    }

    /// What the iPhone's nearby card would show from here, off a walk.
    @ViewBuilder private func nearby(_ screen: NearbyScreen) -> some View {
        switch screen {
        case .nothing:
            scrolling {
                message(title: "Nothing close by", text: "We’ll show something when you get near") {
                    Image("Walking").resizable().scaledToFit().frame(width: 48, height: 48).accessibilityHidden(true)
                }
            }
        case .locating:
            scrolling {
                message(title: "Looking for your location", text: "Shows once your Watch knows where you are") {
                    ProgressView().tint(Palette.cta)
                }
            }
        case .locationOff:
            locationOffNotice
        case .preciseLocationOff:
            preciseLocationOffNotice
        case let .find(item, metres, arrow):
            listed("Then") { more in
                VStack(spacing: 4) {
                    VStack(spacing: 4) {
                        pointer(arrow, height: more ? WalkView.compactArrow : WalkView.fullArrow)
                        distance(metres)
                        findName(item)
                        if let coins = item.coins { coinLine(coins) }
                    }
                    .modifier(OneSentence(label: Spoken.target(item.name, icon: pictureName(item), metres: metres, arrow: arrow,
                                                               coins: item.coins.map(NearbyGuide.coinsText), away: false)))
                    Spacer(minLength: 0)
                }
            }
        case let .arrived(item):
            scrolling(alignment: .top) {
                VStack(spacing: 4) {
                    tick
                    findName(item)
                    subtitle("You’ve arrived")
                    if let text = NearbyGuide.atTreeText(item) { subtitle(text) }
                    otherRows("Then")
                }
            }
        }
    }

    /// The place picked on the iPhone, laid out as a nearby find is.
    @ViewBuilder private func destination(_ place: WatchDestination, _ screen: DestinationScreen) -> some View {
        switch screen {
        case .locating:
            scrolling {
                message(title: place.name, text: "Looking for your location") {
                    picture(place.icon, size: 40)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(Spoken.place(place.name, icon: place.icon)). Looking for your location")
            }
        case .locationOff:
            locationOffNotice
        case .preciseLocationOff:
            preciseLocationOffNotice
        case let .away(metres, arrow):
            listed("Also near") { more in
                VStack(spacing: 4) {
                    VStack(spacing: 4) {
                        pointer(arrow, height: more ? WalkView.compactArrow : WalkView.fullArrow)
                        distance(metres)
                        pictured(place.icon, place.name)
                    }
                    .modifier(OneSentence(label: Spoken.target(place.name, icon: place.icon, metres: metres, arrow: arrow,
                                                               coins: nil, away: false)))
                    Spacer(minLength: 0)
                }
            }
        case .arrived:
            scrolling(alignment: .top) {
                VStack(spacing: 4) {
                    tick
                    pictured(place.icon, place.name)
                    subtitle("You’ve arrived")
                    otherRows("Also near")
                }
            }
        }
    }

    /// The target's screen, with the other finds under it when there are any, scrolling when they do not fit. `content`
    /// is told whether there are, to size the arrow.
    private func listed<Content: View>(_ title: String, @ViewBuilder _ content: @escaping (Bool) -> Content) -> some View {
        scrolling(alignment: .top) {
            if model.others.isEmpty {
                content(false)
            } else {
                VStack(spacing: 8) {
                    content(true)
                    otherRows(title)
                }
            }
        }
    }

    /// Fills the space, and scrolls when the content (large text, a small Watch) is taller than it.
    private func scrolling<Content: View>(alignment: Alignment = .center,
                                          @ViewBuilder _ content: @escaping () -> Content) -> some View {
        GeometryReader { space in
            ScrollView {
                content()
                    .frame(width: space.size.width)
                    .frame(minHeight: space.size.height, alignment: alignment)
            }
        }
    }

    /// The heading and a row for each other find; nothing when there are none.
    @ViewBuilder private func otherRows(_ title: String) -> some View {
        if !model.others.isEmpty {
            VStack(spacing: 4) {
                Text(title.uppercased())
                    .font(.caption2)
                    .foregroundStyle(Palette.muted)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityAddTraits(.isHeader)
                ForEach(model.others) { other in
                    Rectangle()
                        .fill(Palette.line)
                        .frame(height: 1)
                    row(other)
                }
            }
        }
    }

    private func row(_ other: NearbyOther) -> some View {
        HStack(spacing: 4) {
            picture(pictureName(other.item), size: 18)
            // At the largest text sizes the coin and distance go under the name, which would otherwise be squeezed out.
            if typeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 4) {
                    rowName(other)
                    HStack(spacing: 4) { rowFigures(other) }
                }
            } else {
                rowName(other)
                rowFigures(other)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Spoken.row(other.item.name, icon: pictureName(other.item), metres: other.metres,
                                       coins: other.item.coins.map(NearbyGuide.coinsText)))
    }

    private func rowName(_ other: NearbyOther) -> some View {
        Text(other.item.name)
            .font(.footnote.weight(.semibold))
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private func rowFigures(_ other: NearbyOther) -> some View {
        if let coins = other.item.coins { coinBadge(coins) }
        Text(Geo.format(other.metres))
            .font(.footnote.monospacedDigit())
            .foregroundStyle(Palette.muted)
            .fixedSize()
    }

    private func coinBadge(_ coins: Int) -> some View {
        HStack(spacing: 4) {
            Image("CoinFront").resizable().scaledToFit().frame(width: 12, height: 12)
            Text("+\(coins)")
                .font(.caption2.weight(.bold))
                .foregroundStyle(.black)
        }
        .padding(.horizontal, 4)
        .background(Capsule().fill(Palette.cta))
        .fixedSize()
    }

    private func pictureName(_ item: ForestWatchNearby.Item) -> String? {
        item.isTree ? "tree" : item.icon
    }

    /// A find's name beside its picture: the tree for a tree, else the place's own.
    private func findName(_ item: ForestWatchNearby.Item) -> some View {
        pictured(pictureName(item), item.name)
    }

    private func pictured(_ icon: String?, _ text: String) -> some View {
        HStack(spacing: 4) {
            picture(icon, size: 24)
            name(text)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Spoken.place(text, icon: icon))
        .accessibilityAddTraits(.isHeader)
    }

    /// The app's picture for a place, from the asset catalog.
    private func picture(_ icon: String?, size: CGFloat) -> some View {
        Image(WatchDestination.assetName(icon, has: { UIImage(named: $0) != nil }))
            .resizable()
            .scaledToFit()
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }

    /// The arrow's height above a list of other finds. In a scrolling screen it has to be given: nothing else sizes it.
    private static let compactArrow: CGFloat = 60
    private static let fullArrow: CGFloat = 72

    /// The arrow, turning with the wearer; empty space when there is nothing to point from. In a scrolling screen its
    /// height has to be given: nothing else sizes it.
    @ViewBuilder private func pointer(_ arrow: Double?, height: CGFloat) -> some View {
        if let arrow = arrow {
            Arrow()
                .fill(dimmed ? Palette.muted : Palette.cta)
                .aspectRatio(1, contentMode: .fit)
                .rotationEffect(.degrees(arrow))
                .animation(dimmed ? nil : .easeOut(duration: 0.2), value: arrow)
                .frame(height: height)
        } else {
            Color.clear.frame(height: height)
        }
    }

    private func distance(_ metres: Double) -> some View {
        Text(Geo.format(metres))
            .font(.system(size: distanceSize, weight: .bold).monospacedDigit())
            .lineLimit(1)
            .minimumScaleFactor(0.6)
    }

    private func coinLine(_ coins: Int) -> some View {
        HStack(spacing: 4) {
            Image("CoinFront").resizable().scaledToFit().frame(width: 14, height: 14).accessibilityHidden(true)
            Text(NearbyGuide.coinsText(coins))
                .font(.footnote.weight(.bold))
                .foregroundStyle(Palette.cta)
        }
    }

    /// The content filling the screen, with "End walk" below it, reached by scrolling. With an "also near" row the row
    /// follows the content, which still fills the screen so that "End walk" stays below. `content` is told which, to size
    /// the arrow.
    private func endable<Content: View>(@ViewBuilder _ content: @escaping (Bool) -> Content) -> some View {
        GeometryReader { space in
            ScrollView {
                VStack(spacing: 12) {
                    Group {
                        if model.others.isEmpty {
                            content(false)
                                .frame(width: space.size.width)
                                .frame(minHeight: space.size.height)
                        } else {
                            VStack(spacing: 8) {
                                content(true)
                                otherRows("Also near")
                            }
                            .frame(width: space.size.width)
                            .frame(minHeight: space.size.height, alignment: .top)
                        }
                    }
                    Button(action: model.endWalk) {
                        Text("End walk")
                            .font(.footnote)
                            .foregroundStyle(Palette.muted)
                            .frame(maxWidth: .infinity, minHeight: 44)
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
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityAddTraits(.isHeader)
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
            .fixedSize(horizontal: false, vertical: true)
    }

    private func message<Icon: View>(title: String, text: String, @ViewBuilder icon: () -> Icon) -> some View {
        VStack(spacing: 8) {
            icon()
            name(title)
            subtitle(text)
        }
    }

    private func notice(title: String, text: String) -> some View {
        scrolling {
            VStack(spacing: 8) {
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
                .frame(maxWidth: .infinity, minHeight: 44)
                .background(Capsule().fill(Palette.cta))
        }
        .buttonStyle(.plain)
    }
}

/// Reads a group as one element whose value changes often.
private struct OneSentence: ViewModifier {
    let label: String

    func body(content: Content) -> some View {
        content
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(label)
            .accessibilityAddTraits(.updatesFrequently)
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
