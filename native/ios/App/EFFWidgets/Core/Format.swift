import Foundation

enum Format {
    /// 5 km/h, the app's walking pace (js/walks.js walkStopTravelMarkup).
    static let metresPerMinute = 5000.0 / 60

    /// js/normalize.js formatDistance, with the space the approved design has before the unit.
    static func distance(_ metres: Double) -> String {
        if metres.rounded() < 1000 { return "\(Int(metres.rounded())) m" }
        let km = metres / 1000
        var text = String(format: km < 10 ? "%.1f" : "%.0f", km)
        if text.hasSuffix(".0") { text.removeLast(2) }
        return "\(text) km"
    }

    /// Whole kilometres, for "how far is the Forest".
    static func roughDistance(_ metres: Double) -> String {
        metres.rounded() < 1000 ? distance(metres) : "\(Int((metres / 1000).rounded())) km"
    }

    static func duration(minutes: Double) -> String {
        if minutes < 1 { return "< 1 min" }
        if minutes.rounded() < 60 { return "\(Int(minutes.rounded())) min" }
        let whole = Int(minutes.rounded())
        return "\(whole / 60)h \(whole % 60)min"
    }

    static func walkingTime(_ metres: Double) -> String { duration(minutes: metres / metresPerMinute) }

    /// "Here" within the visit radius, else "470 m · 6 min".
    /// Without `here` (an imprecise or old fix) it never says so.
    static func travel(_ metres: Double, here: Bool = true) -> String {
        here && metres <= AroundYou.visitRadius ? "Here" : "\(distance(metres)) · \(walkingTime(metres))"
    }

    /// "10:42", "3:08": a 12-hour clock without am/pm, as designed.
    static func clock(_ ms: Double, _ calendar: Calendar) -> String {
        let parts = calendar.dateComponents([.hour, .minute], from: Date(timeIntervalSince1970: ms / 1000))
        let hour = (parts.hour ?? 0) % 12
        return String(format: "%d:%02d", hour == 0 ? 12 : hour, parts.minute ?? 0)
    }

    static func ago(_ milliseconds: Double) -> String {
        let minutes = Int(milliseconds / 60_000)
        if minutes < 60 { return "\(minutes) minutes ago" }
        let hours = minutes / 60
        if hours < 24 { return hours == 1 ? "1 hour ago" : "\(hours) hours ago" }
        let days = hours / 24
        return days == 1 ? "1 day ago" : "\(days) days ago"
    }

    /// "today", "yesterday", "Tuesday" within the week, else "3 November".
    static func day(_ ms: Double, now: Double, _ calendar: Calendar) -> String {
        let then = Date(timeIntervalSince1970: ms / 1000)
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: then),
                                           to: calendar.startOfDay(for: Date(timeIntervalSince1970: now / 1000))).day ?? 0
        if days <= 0 { return "today" }
        if days == 1 { return "yesterday" }
        let parts = calendar.dateComponents([.weekday, .day, .month], from: then)
        if days < 7 {
            return ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][(parts.weekday ?? 1) - 1]
        }
        let months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
        return "\(parts.day ?? 1) \(months[(parts.month ?? 1) - 1])"
    }

    static func joined(_ words: [String], _ last: String) -> String {
        guard words.count > 1 else { return words.first ?? "" }
        return words.dropLast().joined(separator: ", ") + " \(last) " + words[words.count - 1]
    }

    /// The name as the design writes it: no "Blue Plaque: " prefix, and a tagged tree as "Beech, tag 9931".
    static func name(_ item: WidgetData.Item) -> String {
        if item.kind == "tree" {
            guard let tag = item.tag, tag > 0 else { return treeName(item.name) }
            return "\(treeName(item.name)), tag \(tag)"
        }
        if item.station == true, !item.name.lowercased().hasSuffix("station") { return "\(item.name) station" }
        return item.name.hasPrefix("Blue Plaque: ") ? String(item.name.dropFirst("Blue Plaque: ".count)) : item.name
    }

    private static func treeName(_ name: String) -> String {
        name.hasPrefix("Common ") ? String(name.dropFirst("Common ".count)) : name
    }

    /// "beech", "English oak": the species in a sentence. "tree" when the name is not a species.
    static func species(_ item: WidgetData.Item) -> String {
        let species = ["alder", "ash", "aspen", "beech", "birch", "blackthorn", "cherry", "chestnut", "crab apple", "elm", "hawthorn",
                       "hazel", "holly", "hornbeam", "lime", "maple", "oak", "pine", "plane", "poplar", "rowan", "service tree",
                       "sycamore", "whitebeam", "willow", "yew"]
        let name = treeName(item.name)
        let lower = name.lowercased()
        guard species.contains(where: { lower == $0 || lower.hasSuffix(" \($0)") }) else { return "tree" }
        return name.split(separator: " ").map { ["English", "Turkey", "London", "Norway", "Scots"].contains(String($0)) ? String($0) : $0.lowercased() }
            .joined(separator: " ")
    }

    /// "St John's churchyard: Willingale plaque" reads "Willingale plaque" under a numbered dot.
    static func stopName(_ name: String) -> String {
        name.components(separatedBy: ": ").last ?? name
    }

    static func walkTitle(_ title: String) -> String {
        let lower = title.lowercased()
        return ["walk", "trail", "stroll", "crawl"].contains { lower.contains($0) } ? title : "\(title) walk"
    }
}
