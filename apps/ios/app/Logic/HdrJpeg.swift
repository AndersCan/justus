import Foundation

/// One JPEG with its HDR layer behind it, described twice: Google's form (XMP, and MPF for the
/// place in the file), which Android 14 needs, and ISO 21496-1.
enum HdrJpeg {
  private static let xmpName = "http://ns.adobe.com/xap/1.0/\0"
  private static let isoName = "urn:iso:std:iso:ts:21496:-1\0"
  private static let mpfName = "MPF\0"
  /// From the MPF byte order mark, which its offsets count from, to the list of pictures.
  private static let mpfList = 50

  /// Nil when either is not a JPEG. The layer gets the base's colour profile.
  static func join(base: Data, map: Data, numbers: GainMapNumbers) -> Data? {
    guard let base = JpegFile(base), let map = JpegFile(map) else { return nil }
    var layer = JpegFile.start
    layer.append(part(0xE1, xmpName, Data(layerXmp(numbers).utf8)))
    layer.append(part(0xE2, isoName, numbers.iso))
    layer.append(map.picture(profile: base.profile))
    layer.append(JpegFile.end)

    var out = JpegFile.start
    out.append(part(0xE1, xmpName, Data(baseXmp(layerSize: layer.count).utf8)))
    out.append(part(0xE2, isoName, numbers.iso.prefix(4)))
    let picture = base.picture(profile: base.profile) + JpegFile.end
    let mpfSize = part(0xE2, mpfName, mpf(base: 0, layer: 0, offset: 0)).count
    let total = out.count + mpfSize + picture.count
    // Marker, length and name stand in front of the byte order mark.
    let offset = total - (out.count + 4 + mpfName.utf8.count)
    out.append(part(0xE2, mpfName, mpf(base: total, layer: layer.count, offset: offset)))
    out.append(picture)
    out.append(layer)
    return out
  }

  /// The layer of a file `join` made: a JPEG and its numbers. Nil unless both descriptions are
  /// there and name the same bytes, up to the end of the file.
  static func layer(of file: Data) -> (map: Data, numbers: GainMapNumbers)? {
    guard let base = JpegFile(file), let mpf = base.offset(of: 0xE2, mpfName),
      let xmp = base.part(0xE1, xmpName), base.part(0xE2, isoName) != nil
    else { return nil }
    let mark = mpf + mpfName.utf8.count
    guard let size = file.number(at: mark + mpfList + 20, size: 4),
      let offset = file.number(at: mark + mpfList + 24, size: 4),
      mark + offset == base.size, base.size + size == file.count,
      String(decoding: xmp, as: UTF8.self).contains("Item:Length=\"\(size)\""),
      let map = file.piece(at: base.size, size: size), let layer = JpegFile(map),
      layer.part(0xE1, xmpName) != nil, let iso = layer.part(0xE2, isoName),
      let numbers = GainMapNumbers(iso: Data(iso.dropFirst(isoName.utf8.count)))
    else { return nil }
    return (map, numbers)
  }

  private static func part(_ marker: UInt8, _ name: String, _ body: Data) -> Data {
    var out = Data([0xFF, marker])
    out.add(UInt16(2 + name.utf8.count + body.count))
    out.append(Data(name.utf8))
    out.append(body)
    return out
  }

  private static func mpf(base: Int, layer: Int, offset: Int) -> Data {
    var out = Data([0x4D, 0x4D, 0, 0x2A, 0, 0, 0, 8, 0, 3])
    out.append(contentsOf: [0xB0, 0x00, 0, 7, 0, 0, 0, 4])
    out.append(Data("0100".utf8))
    out.append(contentsOf: [0xB0, 0x01, 0, 4, 0, 0, 0, 1, 0, 0, 0, 2])
    out.append(contentsOf: [0xB0, 0x02, 0, 7, 0, 0, 0, 32, 0, 0, 0, UInt8(mpfList)])
    // No more lists. Then for each picture: kind, size, offset, two unused numbers.
    for number in [0, 0x030000, base, 0, 0, 0, layer, offset, 0] { out.add(UInt32(number)) }
    return out
  }

  private static func layerXmp(_ numbers: GainMapNumbers) -> String {
    let values = [
      ("GainMapMin", numbers.min), ("GainMapMax", numbers.max), ("Gamma", numbers.gamma),
      ("OffsetSDR", numbers.baseOffset), ("OffsetHDR", numbers.offset),
      ("HDRCapacityMin", numbers.baseHeadroom), ("HDRCapacityMax", numbers.headroom),
    ].map { "hdrgm:\($0)=\"\(String(format: "%.6f", $1))\"" }.joined(separator: " ")
    return xmp(
      "<rdf:Description xmlns:hdrgm=\"http://ns.adobe.com/hdr-gain-map/1.0/\""
        + " hdrgm:Version=\"1.0\" \(values) hdrgm:BaseRenditionIsHDR=\"False\"/>")
  }

  private static func baseXmp(layerSize: Int) -> String {
    let item = { (attributes: String) in
      "<rdf:li rdf:parseType=\"Resource\"><Container:Item \(attributes)/></rdf:li>"
    }
    return xmp(
      "<rdf:Description xmlns:hdrgm=\"http://ns.adobe.com/hdr-gain-map/1.0/\""
        + " xmlns:Container=\"http://ns.google.com/photos/1.0/container/\""
        + " xmlns:Item=\"http://ns.google.com/photos/1.0/container/item/\" hdrgm:Version=\"1.0\">"
        + "<Container:Directory><rdf:Seq>"
        + item("Item:Semantic=\"Primary\" Item:Mime=\"image/jpeg\"")
        + item(
          "Item:Semantic=\"GainMap\" Item:Mime=\"image/jpeg\" Item:Length=\"\(layerSize)\"")
        + "</rdf:Seq></Container:Directory></rdf:Description>")
  }

  private static func xmp(_ description: String) -> String {
    "<x:xmpmeta xmlns:x=\"adobe:ns:meta/\">"
      + "<rdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\">"
      + description + "</rdf:RDF></x:xmpmeta>"
  }
}
