import Foundation

/// Offsets count from the start of the data, also in a slice. Nil past the end, so a damaged
/// file is refused instead of ending the app.
extension Data {
  func number(at offset: Int, size: Int) -> Int? {
    guard offset >= 0, size >= 0, size <= 8, offset <= count - size else { return nil }
    let start = startIndex + offset
    let value = self[start..<start + size].reduce(UInt64(0)) { $0 << 8 | UInt64($1) }
    return Int(exactly: value)
  }

  func piece(at offset: Int, size: Int) -> Data? {
    guard offset >= 0, size >= 0, size <= count, offset <= count - size else { return nil }
    return subdata(in: startIndex + offset..<startIndex + offset + size)
  }

  func has(_ text: String, at offset: Int) -> Bool {
    piece(at: offset, size: text.utf8.count) == Data(text.utf8)
  }

  mutating func add<Number: FixedWidthInteger>(_ value: Number) {
    Swift.withUnsafeBytes(of: value.bigEndian) { append(contentsOf: $0) }
  }
}
