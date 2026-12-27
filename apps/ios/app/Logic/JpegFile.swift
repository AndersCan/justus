import Foundation

/// The parts of one JPEG picture. Reading ends at the picture's own end, so another one behind
/// it is left alone.
struct JpegFile {
  struct Part {
    let marker: UInt8
    /// From the marker to the next one: for a scan this holds the pixels too.
    let whole: Range<Int>
    let body: Range<Int>
  }

  static let start = Data([0xFF, 0xD8])
  static let end = Data([0xFF, 0xD9])

  let parts: [Part]
  let size: Int
  private let file: Data

  init?(_ file: Data) {
    guard file.starts(with: Self.start) else { return nil }
    var parts: [Part] = []
    var at = 2
    while true {
      guard file.number(at: at, size: 1) == 0xFF, let marker = file.number(at: at + 1, size: 1)
      else { return nil }
      if marker == 0xFF {
        at += 1
        continue
      }
      if marker == 0xD9 { break }
      guard let length = file.number(at: at + 2, size: 2), length >= 2,
        at + 2 + length <= file.count
      else { return nil }
      let bodyEnd = at + 2 + length
      let next = marker == 0xDA ? Self.scanEnd(file, from: bodyEnd) : bodyEnd
      parts.append(Part(marker: UInt8(marker), whole: at..<next, body: at + 4..<bodyEnd))
      at = next
    }
    self.parts = parts
    self.size = at + 2
    self.file = file
  }

  /// The next marker that is not part of the pixels: those hold `FF 00` and restart marks.
  private static func scanEnd(_ file: Data, from start: Int) -> Int {
    file.withUnsafeBytes { bytes in
      var at = start
      while at + 1 < bytes.count {
        let next = bytes[at + 1]
        if bytes[at] == 0xFF, next != 0, next != 0xFF, !(0xD0...0xD7).contains(next) { return at }
        at += 1
      }
      return bytes.count
    }
  }

  func part(_ marker: UInt8, _ name: String) -> Data? {
    parts.first { $0.marker == marker && file.has(name, at: $0.body.lowerBound) }
      .map { copy($0.body) }
  }

  func offset(of marker: UInt8, _ name: String) -> Int? {
    parts.first { $0.marker == marker && file.has(name, at: $0.body.lowerBound) }?
      .body.lowerBound
  }

  /// The colour profile, as whole parts.
  var profile: Data {
    joined { $0.marker == 0xE2 && file.has("ICC_PROFILE\0", at: $0.body.lowerBound) }
  }

  /// What it takes to show the picture, without start and end. Everything else is left out:
  /// place, camera, comments, previews.
  func picture(profile: Data) -> Data {
    joined { $0.marker == 0xE0 && file.has("JFIF\0", at: $0.body.lowerBound) } + profile
      + joined {
        switch $0.marker {
        case 0xC0...0xCF, 0xDA, 0xDB, 0xDD: return true
        case 0xEE: return file.has("Adobe", at: $0.body.lowerBound)
        default: return false
        }
      }
  }

  /// The same picture with nothing said about where or how it was taken.
  var bare: Data { Self.start + picture(profile: profile) + Self.end }

  private func joined(_ wanted: (Part) -> Bool) -> Data {
    parts.filter(wanted).reduce(into: Data()) { $0.append(copy($1.whole)) }
  }

  private func copy(_ range: Range<Int>) -> Data {
    file.subdata(in: file.startIndex + range.lowerBound..<file.startIndex + range.upperBound)
  }
}
