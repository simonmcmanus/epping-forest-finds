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
        if case .nearby = model.screen {
            heading("Near you")
        } else if case .destination = model.screen {
            heading("Heading to")
        } else if model.screen != .noWalk, let title = model.walk.snapshot?.title {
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

    private func heading(_ text: String) -> some View {
        Text(text)
            .font(.footnote.weight(.semibold))
            .foregroundStyle(Palette.muted)
            .lineLimit(1)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private var content: some View {
        switch model.screen {
        case .noWalk:
            ScrollView {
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
            endable { _ in
                message(title: stop, text: "Waiting for a clearer location fix") {
                    ProgressView().tint(Palette.cta)
                }
            }
        case let .arrived(number, stop):
            endable { _ in VStack(spacing: 2) {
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
            endable { alsoNear in VStack(spacing: 2) {
                pointer(arrow, height: alsoNear ? WalkView.compactArrow : nil)
                distance(metres)
                name(stop)
                Spacer(minLength: 0)
            } }
        }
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
            message(title: "Nothing close by", text: "We’ll show something when you get near") {
                Image("Walking").resizable().scaledToFit().frame(width: 48, height: 48).accessibilityHidden(true)
            }
        case .locating:
            message(title: "Looking for your location", text: "Shows once your Watch knows where you are") {
                ProgressView().tint(Palette.cta)
            }
        case .locationOff:
            locationOffNotice
        case .preciseLocationOff:
            preciseLocationOffNotice
        case let .find(item, metres, arrow):
            listed("Then") { more in
                VStack(spacing: 2) {
                    pointer(arrow, height: more ? WalkView.compactArrow : nil)
                    distance(metres)
                    findName(item)
                    if let coins = item.coins { coinLine(coins) }
                    Spacer(minLength: 0)
                }
            }
        case let .arrived(item):
            ScrollView {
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
            message(title: place.name, text: "Looking for your location") {
                picture(place.icon, size: 40)
            }
        case .locationOff:
            locationOffNotice
        case .preciseLocationOff:
            preciseLocationOffNotice
        case let .away(metres, arrow):
            listed("Also near") { more in
                VStack(spacing: 2) {
                    pointer(arrow, height: more ? WalkView.compactArrow : nil)
                    distance(metres)
                    pictured(place.icon, place.name)
                    Spacer(minLength: 0)
                }
            }
        case .arrived:
            ScrollView {
                VStack(spacing: 4) {
                    tick
                    pictured(place.icon, place.name)
                    subtitle("You’ve arrived")
                    otherRows("Also near")
                }
            }
        }
    }

    /// The target's screen, with the other finds under it when there are any: then the target takes its own height, so
    /// that the list starts on screen, and the whole scrolls. `content` is told which, to size the arrow.
    @ViewBuilder private func listed<Content: View>(_ title: String, @ViewBuilder _ content: @escaping (Bool) -> Content) -> some View {
        if model.others.isEmpty {
            content(false)
        } else {
            ScrollView {
                VStack(spacing: 6) {
                    content(true)
                    otherRows(title)
                }
                .frame(maxWidth: .infinity)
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
            Text(other.item.name)
                .font(.footnote.weight(.semibold))
                .lineLimit(2)
                .minimumScaleFactor(0.8)
                .frame(maxWidth: .infinity, alignment: .leading)
            if let coins = other.item.coins { coinBadge(coins) }
            Text(Geo.format(other.metres))
                .font(.footnote.monospacedDigit())
                .foregroundStyle(Palette.muted)
                .fixedSize()
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spoken(other))
    }

    private func spoken(_ other: NearbyOther) -> String {
        let coins = other.item.coins.map { ", " + NearbyGuide.coinsText($0) } ?? ""
        return "\(other.item.name), \(Geo.format(other.metres))\(coins)"
    }

    private func coinBadge(_ coins: Int) -> some View {
        HStack(spacing: 2) {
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

    /// The arrow, turning with the wearer; empty space when there is nothing to point from. `height` fixes its size.
    @ViewBuilder private func pointer(_ arrow: Double?, height: CGFloat? = nil) -> some View {
        if let arrow = arrow {
            Arrow()
                .fill(dimmed ? Palette.muted : Palette.cta)
                .aspectRatio(1, contentMode: .fit)
                .rotationEffect(.degrees(arrow))
                .animation(dimmed ? nil : .easeOut(duration: 0.2), value: arrow)
                .frame(height: height)
                .frame(maxHeight: height ?? 76)
                .accessibilityLabel(direction(arrow))
        } else if let height = height {
            Color.clear.frame(height: height)
        } else {
            Spacer(minLength: 0)
        }
    }

    private func distance(_ metres: Double) -> some View {
        Text(Geo.format(metres))
            .font(.system(size: 38, weight: .bold).monospacedDigit())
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

    /// The content at full height, with "End walk" below it, reached by scrolling. With an "also near" row the content
    /// takes its own height and the row follows it, still filling the screen so that "End walk" stays below. `content`
    /// is told which, to size the arrow.
    private func endable<Content: View>(@ViewBuilder _ content: @escaping (Bool) -> Content) -> some View {
        GeometryReader { space in
            ScrollView {
                VStack(spacing: 12) {
                    if model.others.isEmpty {
                        content(false)
                            .frame(width: space.size.width, height: space.size.height)
                    } else {
                        VStack(spacing: 6) {
                            content(true)
                            otherRows("Also near")
                        }
                        .frame(width: space.size.width)
                        .frame(minHeight: space.size.height, alignment: .top)
                    }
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
