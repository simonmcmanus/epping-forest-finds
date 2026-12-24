import Foundation

// widget-data.json holds the places; trees are cut into files of 0.01 degree cells (trees/<latIdx>_<lonIdx>.json), so the
// widget only ever decodes the ones round the person (its memory limit is small).

private struct TreeTile: Decodable {
    var items: [WidgetData.Item]
}

extension AroundYou {
    /// How far out to look for trees before giving up: past the listed radius, for "the nearest beyond".
    static let treeSearchRadius = 5_000.0
    private static let cellsPerDegree = 100.0

    /// widget-data.json from `folder`, with the trees any state can need round `fix` added to `items`. No fix, no trees.
    public static func loadData(folder: URL, near fix: LocationFix?) throws -> WidgetData {
        let decoder = JSONDecoder()
        var data = try decoder.decode(WidgetData.self, from: Data(contentsOf: folder.appendingPathComponent("widget-data.json")))
        guard let fix = fix else { return data }
        var unread = Set(data.treeCells ?? [])

        func read(_ latIndex: Int, _ lonIndex: Int) throws -> [WidgetData.Item] {
            let name = "\(latIndex)_\(lonIndex)"
            // A tile that is not there just has no trees.
            guard unread.remove(name) != nil,
                  let bytes = try? Data(contentsOf: folder.appendingPathComponent("trees/\(name).json")) else { return [] }
            return try decoder.decode(TreeTile.self, from: bytes).items
        }
        func index(_ degrees: Double) -> Int { Int((degrees * cellsPerDegree).rounded(.down)) }

        // Nearest cell first, until no unread one can hold a tree nearer than the second nearest read (the list leaves out
        // a tree checked in at, so it needs two).
        let cells = unread.compactMap { name -> (lat: Int, lon: Int, metres: Double)? in
            let parts = name.split(separator: "_").compactMap { Int($0) }
            guard parts.count == 2 else { return nil }
            // The distance to the cell's nearest point.
            let lat = min(max(fix.lat, Double(parts[0]) / cellsPerDegree), Double(parts[0] + 1) / cellsPerDegree)
            let lon = min(max(fix.lon, Double(parts[1]) / cellsPerDegree), Double(parts[1] + 1) / cellsPerDegree)
            return (parts[0], parts[1], Geo.metres(fix.lat, fix.lon, lat, lon))
        }.sorted { ($0.metres, $0.lat, $0.lon) < ($1.metres, $1.lat, $1.lon) }
        var nearest: [Double] = []
        for cell in cells {
            let enough = nearest.count == 2 ? max(nearest[1], leaveRadius) : treeSearchRadius
            if cell.metres > min(enough, treeSearchRadius) { break }
            let trees = try read(cell.lat, cell.lon)
            data.items += trees
            for tree in trees {
                nearest = Array((nearest + [Geo.metres(fix.lat, fix.lon, tree.lat, tree.lon)]).sorted().prefix(2))
            }
        }

        // On a walk, its nearest route tree takes its picture from the tree's own record, which may be further out. Only
        // that record is kept: any of the walks starting round here could be the one in progress, and a tile is large.
        let reach = leaveRadius / (Geo.earthRadius * Double.pi / 180)
        var keys = Set<String>(), tiles: [(Int, Int)] = []
        for walk in data.walks where walk.stops.contains(where: { Geo.metres(fix.lat, fix.lon, $0.lat, $0.lon) <= onWalkRadius }) {
            let nearest = (walk.checkpoints ?? [])
                .map { (point: $0, metres: Geo.metres(fix.lat, fix.lon, $0.lat, $0.lon)) }
                .min { $0.metres < $1.metres }
            guard let tree = nearest, tree.metres <= listRadius, let key = tree.point.key else { continue }
            keys.insert(key)
            let wide = reach / cos(tree.point.lat * Double.pi / 180)
            for y in index(tree.point.lat - reach)...index(tree.point.lat + reach) {
                for x in index(tree.point.lon - wide)...index(tree.point.lon + wide) { tiles.append((y, x)) }
            }
        }
        for (y, x) in tiles { data.items += try read(y, x).filter { keys.contains($0.key) } }
        return data
    }
}
