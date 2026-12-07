import CoreGraphics
import Foundation

struct ContributionFace {
  let points: [CGPoint]
  let depth: Double
  let level: Int
  let shade: Double
}
enum ContributionGeometry {
  static func faces(days: [ContributionDay], weeks: Int, size: CGSize) -> [ContributionFace] {
    guard !days.isEmpty else { return [] }
    let maximum = Double(max(1, days.map(\.count).max() ?? 1))
    let cosine = cos(0.38)
    let sine = sin(0.38)
    func point(_ column: Double, _ row: Double, _ elevation: Double) -> CGPoint {
      CGPoint(
        x: (column - Double(weeks) / 2) * cosine - (row - 3.5) * sine,
        y: ((column - Double(weeks) / 2) * sine + (row - 3.5) * cosine) * 0.55 - elevation)
    }
    var raw: [ContributionFace] = []
    for day in days {
      let column = Double(day.week)
      let row = Double(day.weekday)
      let elevation = day.count > 0 ? 0.35 + 5 * sqrt(Double(day.count) / maximum) : 0.12
      let topLeft = point(column, row, elevation)
      let topRight = point(column + 0.78, row, elevation)
      let bottomRight = point(column + 0.78, row + 0.78, elevation)
      let bottomLeft = point(column, row + 0.78, elevation)
      let depth = (column + 0.39 - Double(weeks) / 2) * sine + (row + 0.39 - 3.5) * cosine
      raw.append(
        ContributionFace(
          points: [topRight, point(column + 0.78, row, 0),
            point(column + 0.78, row + 0.78, 0), bottomRight], depth: depth,
          level: day.level, shade: 0.75))
      raw.append(
        ContributionFace(
          points: [bottomLeft, bottomRight, point(column + 0.78, row + 0.78, 0),
            point(column, row + 0.78, 0)], depth: depth,
          level: day.level, shade: 0.88))
      raw.append(ContributionFace(
        points: [topLeft, topRight, bottomRight, bottomLeft], depth: depth, level: day.level, shade: 1))
    }
    let points = raw.flatMap(\.points)
    let minX = points.map(\.x).min() ?? 0
    let maxX = points.map(\.x).max() ?? 1
    let minY = points.map(\.y).min() ?? 0
    let maxY = points.map(\.y).max() ?? 1
    let scale = max(
      0, min((size.width - 8) / max(1, maxX - minX), (size.height - 8) / max(1, maxY - minY)))
    let left = (size.width - (maxX - minX) * scale) / 2
    let top = (size.height - (maxY - minY) * scale) / 2
    return raw.enumerated().sorted {
      $0.element.depth == $1.element.depth
        ? $0.offset < $1.offset : $0.element.depth < $1.element.depth
    }.map { _, face in
      ContributionFace(
        points: face.points.map {
          CGPoint(x: left + ($0.x - minX) * scale, y: top + ($0.y - minY) * scale)
        }, depth: face.depth, level: face.level, shade: face.shade)
    }
  }
}
