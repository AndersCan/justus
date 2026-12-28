import Foundation

/// The `tmap` item of a HEIC file. ImageIO hands out the pixels of the ISO layer; the numbers
/// that go with them are read here.
enum ToneMapItem {
  /// The numbers for the file's main picture; nil when there are none or they cannot be used.
  static func numbers(in file: Data) -> GainMapNumbers? {
    guard let meta = boxes(file, 0..<file.count).first(where: { $0.type == "meta" }),
      meta.body.count > 4
    else { return nil }
    let parts = boxes(file, meta.body.lowerBound + 4..<meta.body.upperBound)
    func body(_ type: String) -> Range<Int>? { parts.first { $0.type == type }?.body }
    guard let pitm = body("pitm"), let iinf = body("iinf"), let iref = body("iref"),
      let iloc = body("iloc"),
      let main = file.number(at: pitm.lowerBound + 4, size: idSize(file, pitm, wideFrom: 1)),
      let item = toneMaps(file, iinf).first(where: { first(file, iref, from: $0) == main }),
      let payload = content(file, iloc: iloc, idat: body("idat"), of: item),
      payload.first == 0
    else { return nil }
    return GainMapNumbers(iso: Data(payload.dropFirst()))
  }

  private struct Box {
    let type: String
    let body: Range<Int>
  }

  /// The boxes in `range`, up to the first one that does not fit.
  private static func boxes(_ file: Data, _ range: Range<Int>) -> [Box] {
    var found: [Box] = []
    var at = range.lowerBound
    while at + 8 <= range.upperBound, var size = file.number(at: at, size: 4),
      let name = file.piece(at: at + 4, size: 4)
    {
      var head = 8
      if size == 1 {
        guard let long = file.number(at: at + 8, size: 8) else { break }
        size = long
        head = 16
      } else if size == 0 {
        size = range.upperBound - at
      }
      guard size >= head, size <= range.upperBound - at else { break }
      found.append(Box(type: String(decoding: name, as: UTF8.self), body: at + head..<at + size))
      at += size
    }
    return found
  }

  /// Item numbers take 2 bytes, and 4 from a box version on that differs by box.
  private static func idSize(_ file: Data, _ body: Range<Int>, wideFrom version: Int) -> Int {
    (file.number(at: body.lowerBound, size: 1) ?? 0) >= version ? 4 : 2
  }

  private static func toneMaps(_ file: Data, _ iinf: Range<Int>) -> [Int] {
    let start = iinf.lowerBound + 4 + idSize(file, iinf, wideFrom: 1)
    guard start <= iinf.upperBound else { return [] }
    return boxes(file, start..<iinf.upperBound).compactMap { entry in
      let size = idSize(file, entry.body, wideFrom: 3)
      let id = entry.body.lowerBound + 4
      guard entry.type == "infe", file.has("tmap", at: id + size + 2) else { return nil }
      return file.number(at: id, size: size)
    }
  }

  /// The first picture `item` is derived from: the one its numbers apply to.
  private static func first(_ file: Data, _ iref: Range<Int>, from item: Int) -> Int? {
    guard iref.count >= 4 else { return nil }
    let size = idSize(file, iref, wideFrom: 1)
    let link = boxes(file, iref.lowerBound + 4..<iref.upperBound).first {
      $0.type == "dimg" && file.number(at: $0.body.lowerBound, size: size) == item
    }
    return link.flatMap { file.number(at: $0.body.lowerBound + size + 2, size: size) }
  }

  private static func content(
    _ file: Data, iloc: Range<Int>, idat: Range<Int>?, of item: Int
  ) -> Data? {
    var at = iloc.lowerBound
    func next(_ size: Int) -> Int? {
      guard at + size <= iloc.upperBound, let value = file.number(at: at, size: size) else {
        return nil
      }
      at += size
      return value
    }
    guard let version = next(1), next(3) != nil, let sizes = next(2) else { return nil }
    let wide = version < 2 ? 2 : 4
    let (offsetSize, lengthSize) = (sizes >> 12, sizes >> 8 & 15)
    let (baseSize, indexSize) = (sizes >> 4 & 15, version == 0 ? 0 : sizes & 15)
    guard let count = next(wide) else { return nil }
    for _ in 0..<count {
      guard let id = next(wide), let method = version == 0 ? 0 : next(2), next(2) != nil,
        let base = next(baseSize), let extents = next(2)
      else { return nil }
      // With all three sizes zero a round reads nothing, so the end of the box never stops it: a
      // small file could ask for billions.
      guard extents <= 1 || indexSize + offsetSize + lengthSize > 0 else { return nil }
      var out = Data()
      for _ in 0..<extents {
        guard next(indexSize) != nil, let offset = next(offsetSize), let length = next(lengthSize)
        else { return nil }
        guard id == item else { continue }
        guard length <= GainMapNumbers.isoSize + 1, base < file.count, offset < file.count,
          let start = method & 15 == 0 ? 0 : method & 15 == 1 ? idat?.lowerBound : nil,
          let piece = file.piece(at: start + base + offset, size: length)
        else { return nil }
        out.append(piece)
      }
      if id == item { return out }
    }
    return nil
  }
}
