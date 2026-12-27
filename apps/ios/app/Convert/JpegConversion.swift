import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Makes an upright JPEG of a photo other phones cannot open: every pixel, no place, no camera
/// data. The HDR layer is joined by hand, because ImageIO writes one that Android does not read.
enum JpegConversion {
  enum Refusal: Error, Equatable {
    case unreadable
    case tooManyPixels
    case hdrColors
    case noLayer(String)
    case notWritten
    case layerLost
    case late
  }

  static let maxPixels = 50_000_000
  static let quality = 0.9
  private static let grayPixels = 0x4C30_3038  // "L008"

  /// Leaves nothing at `out` when it throws, as it does once `deadline` has passed: nobody waits
  /// for the file by then.
  static func make(from source: URL, to out: URL, hdr: Bool, deadline: Date) throws {
    try? FileManager.default.removeItem(at: out)
    do {
      let jpeg = try autoreleasepool { try converted(source, hdr: hdr) }
      try jpeg.write(to: out)
      try autoreleasepool { try check(out, hdr: hdr) }
      guard Date() < deadline else { throw Refusal.late }
    } catch {
      try? FileManager.default.removeItem(at: out)
      throw error
    }
  }

  /// Whether a failure says nothing about the photo, so that the same phone may make it later.
  static func isPassing(_ error: Error) -> Bool {
    (error as? Refusal) == .late
      || VideoFailure.from(error, fallback: .failed).code == .noSpace
  }

  private static func converted(_ url: URL, hdr: Bool) throws -> Data {
    let photo = try Photo(url)
    let base = try autoreleasepool { try encode(try photo.upright()) }
    guard hdr else {
      guard let file = JpegFile(base) else { throw Refusal.notWritten }
      return file.bare
    }
    let layer = try layer(of: photo, file: url)
    let map = try encode(try image(of: layer.map.upright(photo.orientation)))
    guard let joined = HdrJpeg.join(base: base, map: map, numbers: layer.numbers) else {
      throw Refusal.notWritten
    }
    return joined
  }

  private struct Photo {
    let source: CGImageSource
    let index: Int
    let width: Int
    let height: Int
    let orientation: Int
    let properties: [CFString: Any]

    init(_ url: URL) throws {
      let keepNothing = [kCGImageSourceShouldCache: false] as CFDictionary
      guard let source = CGImageSourceCreateWithURL(url as CFURL, keepNothing) else {
        throw Refusal.unreadable
      }
      let index = CGImageSourceGetPrimaryImageIndex(source)
      guard
        let properties = CGImageSourceCopyPropertiesAtIndex(source, index, nil) as? [CFString: Any],
        let width = (properties[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue,
        let height = (properties[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue,
        width > 0, height > 0
      else { throw Refusal.unreadable }
      guard width <= maxPixels, height <= maxPixels, width * height <= maxPixels else {
        throw Refusal.tooManyPixels
      }
      self.source = source
      self.index = index
      self.width = width
      self.height = height
      self.orientation = (properties[kCGImagePropertyOrientation] as? NSNumber)?.intValue ?? 1
      self.properties = properties
    }

    /// A thumbnail as large as the photo: ImageIO turns it on the way, without a second bitmap.
    func upright() throws -> CGImage {
      let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: max(width, height),
        kCGImageSourceShouldCache: false,
      ]
      guard let image = CGImageSourceCreateThumbnailAtIndex(source, index, options as CFDictionary)
      else { throw Refusal.unreadable }
      let shown = orientation >= 5 ? (height, width) : (width, height)
      guard (image.width, image.height) == shown else { throw Refusal.unreadable }
      // A JPEG of these colours looks washed out wherever it is opened.
      if let space = image.colorSpace, CGColorSpaceUsesITUR_2100TF(space) {
        throw Refusal.hdrColors
      }
      return image
    }
  }

  private typealias Layer = (map: GrayMap, numbers: GainMapNumbers)

  /// The ISO layer when there is one that can be used, else Apple's own.
  private static func layer(of photo: Photo, file: URL) throws -> Layer {
    var refusal = Refusal.noLayer("none")
    for read in [isoLayer, appleLayer] {
      do {
        if let layer = try read(photo, file) { return layer }
      } catch let seen as Refusal {
        refusal = seen
      }
    }
    throw refusal
  }

  private static func isoLayer(of photo: Photo, file: URL) throws -> Layer? {
    guard #available(iOS 18.0, *),
      let numbers = ToneMapItem.numbers(in: try Data(contentsOf: file, options: .mappedIfSafe)),
      let info = isoInfo(photo.source, photo.index)
    else { return nil }
    return (try map(info, of: photo), numbers)
  }

  private static func appleLayer(of photo: Photo, file: URL) throws -> Layer? {
    guard
      let info = CGImageSourceCopyAuxiliaryDataInfoAtIndex(
        photo.source, photo.index, kCGImageAuxiliaryDataTypeHDRGainMap)
    else { return nil }
    let map = try map(info, of: photo)
    guard let maker = photo.properties[kCGImagePropertyMakerAppleDictionary] as? [String: Any],
      let maker33 = (maker["33"] as? NSNumber)?.doubleValue,
      let maker48 = (maker["48"] as? NSNumber)?.doubleValue
    else { throw Refusal.noLayer("no maker note") }
    let stops = AppleGainMap.stops(maker33: maker33, maker48: maker48)
    guard let numbers = GainMapNumbers(stops: stops) else { throw Refusal.noLayer("no headroom") }
    return (map.replaced(by: AppleGainMap.isoValues(stops: stops)), numbers)
  }

  /// For a file known to have an ISO layer: iOS 18.5 now and then says there is none, and hands it
  /// out when asked again.
  @available(iOS 18.0, *)
  private static func isoInfo(_ source: CGImageSource, _ index: Int) -> CFDictionary? {
    for _ in 0..<4 {
      if let info = CGImageSourceCopyAuxiliaryDataInfoAtIndex(
        source, index, kCGImageAuxiliaryDataTypeISOGainMap)
      {
        return info
      }
    }
    return nil
  }

  /// The layer's pixels as they are stored: not yet turned.
  private static func map(_ info: CFDictionary, of photo: Photo) throws -> GrayMap {
    guard let info = info as? [CFString: Any],
      let data = info[kCGImageAuxiliaryDataInfoData] as? Data,
      let about = info[kCGImageAuxiliaryDataInfoDataDescription] as? [CFString: Any]
    else { throw Refusal.noLayer("no pixels") }
    func number(_ key: CFString) -> Int { (about[key] as? NSNumber)?.intValue ?? 0 }
    let format = number(kCGImagePropertyPixelFormat)
    guard format == grayPixels else { throw Refusal.noLayer("pixel format \(format)") }
    guard
      let map = GrayMap(
        data, width: number(kCGImagePropertyWidth), height: number(kCGImagePropertyHeight),
        bytesPerRow: number(kCGImagePropertyBytesPerRow)),
      // The same shape as the photo, or it would be turned the wrong way.
      map.width <= photo.width, map.height <= photo.height,
      abs(map.width * photo.height - map.height * photo.width) <= 2 * max(photo.width, photo.height)
    else { throw Refusal.noLayer("size") }
    return map
  }

  private static func image(of map: GrayMap) throws -> CGImage {
    guard let provider = CGDataProvider(data: Data(map.pixels) as CFData),
      let image = CGImage(
        width: map.width, height: map.height, bitsPerComponent: 8, bitsPerPixel: 8,
        bytesPerRow: map.width, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: [],
        provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
    else { throw Refusal.notWritten }
    return image
  }

  private static func encode(_ image: CGImage) throws -> Data {
    let data = NSMutableData()
    guard
      let dest = CGImageDestinationCreateWithData(
        data, UTType.jpeg.identifier as CFString, 1, nil)
    else { throw Refusal.notWritten }
    CGImageDestinationAddImage(
      dest, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
    guard CGImageDestinationFinalize(dest) else { throw Refusal.notWritten }
    return data as Data
  }

  /// Reads the written file back: a photo that lost its HDR must never pass as the photo.
  private static func check(_ out: URL, hdr: Bool) throws {
    let file = try Data(contentsOf: out, options: .mappedIfSafe)
    guard let source = CGImageSourceCreateWithData(file as CFData, nil),
      CGImageSourceCopyPropertiesAtIndex(source, 0, nil) != nil
    else { throw Refusal.notWritten }
    guard hdr else { return }
    guard let layer = HdrJpeg.layer(of: file), let map = pixels(of: layer.map), !map.isFlat else {
      throw Refusal.layerLost
    }
    if #available(iOS 18.0, *), isoInfo(source, 0) == nil { throw Refusal.layerLost }
  }

  private static func pixels(of jpeg: Data) -> GrayMap? {
    guard let source = CGImageSourceCreateWithData(jpeg as CFData, nil),
      let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
      let context = CGContext(
        data: nil, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)
    else { return nil }
    context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
    guard let start = context.data else { return nil }
    let drawn = Data(bytes: start, count: context.bytesPerRow * image.height)
    return GrayMap(
      drawn, width: image.width, height: image.height, bytesPerRow: context.bytesPerRow)
  }
}
