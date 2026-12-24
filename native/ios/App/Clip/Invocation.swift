import Foundation

/// The walk a sign's address names. Only https on the site's own two hosts, `/walks/<id>`, and an id made
/// of `a-z`, `0-9` and `-`; anything else is not a sign and is never loaded.
struct WalkInvocation: Equatable {
    static let siteHost = "www.eppingforestfinds.uk"
    static let siteHosts: Set<String> = ["www.eppingforestfinds.uk", "eppingforestfinds.uk"]
    private static let idCharacters = Set("abcdefghijklmnopqrstuvwxyz0123456789-")

    let walkId: String
    let fromSign: Bool

    init?(url: URL) {
        guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.scheme?.lowercased() == "https",
              let host = parts.host?.lowercased(), Self.siteHosts.contains(host),
              parts.port == nil, parts.user == nil, parts.password == nil else { return nil }
        var segments = parts.percentEncodedPath.split(separator: "/", omittingEmptySubsequences: false)
        if segments.last == "" { segments.removeLast() }
        guard segments.count == 3, segments[0] == "", segments[1] == "walks",
              !segments[2].isEmpty, segments[2].allSatisfy({ Self.idCharacters.contains($0) }) else { return nil }
        walkId = String(segments[2])
        fromSign = parts.queryItems?.contains { $0.name == "from" && $0.value == "sign" } ?? false
    }

    /// The page to load: rebuilt from the parsed parts, so nothing else in the scanned address reaches the web view.
    var pageURL: URL {
        var parts = URLComponents()
        parts.scheme = "https"
        parts.host = Self.siteHost
        parts.path = "/walks/\(walkId)"
        if fromSign { parts.queryItems = [URLQueryItem(name: "from", value: "sign")] }
        return parts.url!
    }
}
