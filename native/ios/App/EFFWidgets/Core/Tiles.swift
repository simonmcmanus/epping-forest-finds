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
        return data
    }
}
