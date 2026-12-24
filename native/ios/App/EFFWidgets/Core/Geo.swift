import Foundation

enum Geo {
    static let earthRadius = 6_371_000.0

    /// Haversine, as js/normalize.js distanceMetres.
    static func metres(_ lat1: Double, _ lon1: Double, _ lat2: Double, _ lon2: Double) -> Double {
        let rad = Double.pi / 180
        let dPhi = (lat2 - lat1) * rad, dLambda = (lon2 - lon1) * rad
        let a = pow(sin(dPhi / 2), 2) + cos(lat1 * rad) * cos(lat2 * rad) * pow(sin(dLambda / 2), 2)
        return 2 * earthRadius * atan2(sqrt(a), sqrt(max(0, 1 - a)))
    }

    static func contains(_ ring: [[Double]], lat: Double, lon: Double) -> Bool {
        var inside = false
        var j = ring.count - 1
        for i in ring.indices {
            let a = ring[i], b = ring[j]
            if (a[1] > lat) != (b[1] > lat), lon < (b[0] - a[0]) * (lat - a[1]) / (b[1] - a[1]) + a[0] { inside.toggle() }
            j = i
        }
        return inside
    }

    static func contains(rings: [[[Double]]], lat: Double, lon: Double) -> Bool {
        rings.contains { contains($0, lat: lat, lon: lon) }
    }

    /// Metres to the nearest edge (0 inside). Flat projection round the point: plenty at these distances.
    static func metresTo(rings: [[[Double]]], lat: Double, lon: Double) -> Double {
        if contains(rings: rings, lat: lat, lon: lon) { return 0 }
        let ky = earthRadius * Double.pi / 180
        let kx = ky * cos(lat * Double.pi / 180)
        var best = Double.infinity
        for ring in rings where !ring.isEmpty {
            var j = ring.count - 1
            for i in ring.indices {
                let ax = (ring[j][0] - lon) * kx, ay = (ring[j][1] - lat) * ky
                let dx = (ring[i][0] - lon) * kx - ax, dy = (ring[i][1] - lat) * ky - ay
                let length = dx * dx + dy * dy
                let t = length > 0 ? max(0, min(1, -(ax * dx + ay * dy) / length)) : 0
                best = min(best, hypot(ax + t * dx, ay + t * dy))
                j = i
            }
        }
        return best
    }
}
