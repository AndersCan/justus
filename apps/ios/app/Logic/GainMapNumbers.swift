import Foundation

/// How an HDR layer is applied, as ISO 21496-1 writes it for a layer with one channel:
/// versions and flags in 5 bytes, then seven fractions of 8 bytes.
struct GainMapNumbers: Equatable {
  static let isoSize = 61

  let iso: Data
  let baseHeadroom: Double
  let headroom: Double
  let min: Double
  let max: Double
  let gamma: Double
  let baseOffset: Double
  let offset: Double

  /// Nil for a colour layer, a newer version, or numbers that make no picture brighter.
  init?(iso: Data) {
    guard iso.count == Self.isoSize, iso.number(at: 0, size: 2) == 0,
      let flags = iso.number(at: 4, size: 1), flags & ~0x40 == 0,
      let baseHeadroom = Self.fraction(iso, at: 5), let headroom = Self.fraction(iso, at: 13),
      let min = Self.fraction(iso, at: 21, signed: true),
      let max = Self.fraction(iso, at: 29, signed: true),
      let gamma = Self.fraction(iso, at: 37),
      let baseOffset = Self.fraction(iso, at: 45, signed: true),
      let offset = Self.fraction(iso, at: 53, signed: true),
      headroom > baseHeadroom, max > min, gamma > 0
    else { return nil }
    self.iso = iso
    self.baseHeadroom = baseHeadroom
    self.headroom = headroom
    self.min = min
    self.max = max
    self.gamma = gamma
    self.baseOffset = baseOffset
    self.offset = offset
  }

  /// A layer that goes evenly from no gain to `stops`, each stop twice as bright.
  init?(stops: Double) {
    guard stops > 0, stops < 16 else { return nil }
    let million: UInt32 = 1_000_000
    let top = UInt32((stops * Double(million)).rounded())
    var iso = Data([0, 0, 0, 0, 0x40])
    for over in [0, top, 0, top, million, 0, 0] {
      iso.add(over)
      iso.add(million)
    }
    self.init(iso: iso)
  }

  private static func fraction(_ iso: Data, at offset: Int, signed: Bool = false) -> Double? {
    guard let over = iso.number(at: offset, size: 4),
      let under = iso.number(at: offset + 4, size: 4),
      under > 0
    else { return nil }
    let value = signed ? Double(Int32(truncatingIfNeeded: over)) : Double(over)
    return value / Double(under)
  }
}
