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

        func read(_ latIndex: Int, _ lonIndex: Int) throws {
            let name = "\(latIndex)_\(lonIndex)"
            // A tile that is not there just has no trees.
            guard unread.remove(name) != nil,
                  let bytes = try? Data(contentsOf: folder.appendingPathComponent("trees/\(name).json")) else { return }
            data.items += try decoder.decode(TreeTile.self, from: bytes).items
        }
        func index(_ degrees: Double) -> Int { Int((degrees * cellsPerDegree).rounded(.down)) }

        // Outwards a ring at a time until two trees (the list leaves out one checked in at) are certainly the nearest.
        let row = index(fix.lat), column = index(fix.lon)
        var ring = 0
        while !unread.isEmpty {
            for y in (row - ring)...(row + ring) {
                for x in (column - ring)...(column + ring) where abs(y - row) == ring || abs(x - column) == ring {
                    try read(y, x)
                }
            }
            // Everything this near the fix has been read.
            let south = Double(row - ring) / cellsPerDegree, north = Double(row + ring + 1) / cellsPerDegree
            let west = Double(column - ring) / cellsPerDegree, east = Double(column + ring + 1) / cellsPerDegree
            let covered = min(Geo.metres(fix.lat, fix.lon, south, fix.lon), Geo.metres(fix.lat, fix.lon, north, fix.lon),
                              Geo.metres(fix.lat, fix.lon, fix.lat, west), Geo.metres(fix.lat, fix.lon, fix.lat, east))
            if covered >= treeSearchRadius { break }
            let near = data.items.lazy.filter { $0.kind == "tree" && Geo.metres(fix.lat, fix.lon, $0.lat, $0.lon) <= covered }
            if covered >= leaveRadius && near.prefix(2).count == 2 { break }
            ring += 1
        }

        // On a walk, its nearest route tree takes its picture from the tree's own record, which may be further out.
        let reach = leaveRadius / (Geo.earthRadius * Double.pi / 180)
        for walk in data.walks where walk.stops.contains(where: { Geo.metres(fix.lat, fix.lon, $0.lat, $0.lon) <= onWalkRadius }) {
            let nearest = (walk.checkpoints ?? [])
                .map { (point: $0, metres: Geo.metres(fix.lat, fix.lon, $0.lat, $0.lon)) }
                .min { $0.metres < $1.metres }
            guard let tree = nearest, tree.metres <= listRadius else { continue }
            let wide = reach / cos(tree.point.lat * Double.pi / 180)
            for y in index(tree.point.lat - reach)...index(tree.point.lat + reach) {
                for x in index(tree.point.lon - wide)...index(tree.point.lon + wide) { try read(y, x) }
            }
        }
        return data
    }
}
