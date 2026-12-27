import Foundation

/// Apple's own HDR layer, from before iOS 18 wrote the ISO one, turned into the ISO form.
/// Formula: developer.apple.com, "Applying Apple HDR effect to your photos".
enum AppleGainMap {
  /// How many times brighter the layer can make a pixel, as stops. `maker33` and `maker48` are
  /// those entries of the Apple maker note.
  static func stops(maker33: Double, maker48: Double) -> Double {
    let stops: Double
    if maker33 < 1 {
      stops = maker48 <= 0.01 ? -20 * maker48 + 1.8 : -0.101 * maker48 + 1.601
    } else {
      stops = maker48 <= 0.01 ? -70 * maker48 + 3 : -0.303 * maker48 + 2.303
    }
    return max(stops, 0)
  }

  /// Apple's gain is `1 + (headroom - 1) * map`, with the map in Rec. 709 coding; ISO stores the
  /// logarithm of the gain. One entry for each value of the map.
  static func isoValues(stops: Double) -> [UInt8] {
    let headroom = pow(2, stops)
    return (0...255).map { value in
      let coded = Double(value) / 255
      let linear = coded < 0.081 ? coded / 4.5 : pow((coded + 0.099) / 1.099, 1 / 0.45)
      return UInt8((255 * log2(1 + (headroom - 1) * linear) / stops).rounded())
    }
  }
}
