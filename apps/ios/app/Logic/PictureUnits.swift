import Foundation

/// The parts of a stored H.264 frame that a decoder needs. Cameras and apps put
/// text beside them, such as the place, the camera and captions, and a copied
/// frame would carry it along.
enum PictureUnits {
  /// Slices, parameter sets, and the marks that start or end a picture.
  private static let kept: Set<UInt8> = [1, 2, 3, 4, 5, 7, 8, 9, 10, 11]

  /// The frame without its other units, or nil when it is cut off. Every unit
  /// starts with its own length, written in `lengthBytes` bytes.
  static func only(in frame: Data, lengthBytes: Int) -> Data? {
    let bytes = [UInt8](frame)
    var out = Data(capacity: bytes.count)
    var at = 0
    while at < bytes.count {
      let start = at + lengthBytes
      guard start <= bytes.count else { return nil }
      let end = start + bytes[at..<start].reduce(0) { $0 << 8 | Int($1) }
      guard end <= bytes.count else { return nil }
      if end > start, kept.contains(bytes[start] & 0x1f) { out.append(contentsOf: bytes[at..<end]) }
      at = end
    }
    return out
  }
}
