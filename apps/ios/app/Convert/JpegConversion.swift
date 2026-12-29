import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Makes an upright JPEG of a photo the page cannot show, for this phone's screen only: every
/// pixel, without HDR.
enum JpegConversion {
  enum Refusal: Error, Equatable {
    case unreadable
    case tooManyPixels
    case hdrColors
    case notWritten
    case late
  }

  static let maxPixels = 52_000_000
  static let quality = 0.9

  /// Leaves nothing at `out` when it throws, as it does once `deadline` has passed: nobody waits
  /// for the file by then.
  static func make(from source: URL, to out: URL, deadline: Date) throws {
    try? FileManager.default.removeItem(at: out)
    do {
      let jpeg = try autoreleasepool { try encode(try Photo(source).upright()) }
      try jpeg.write(to: out)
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

  private struct Photo {
    let source: CGImageSource
    let index: Int
    let width: Int
    let height: Int
    let orientation: Int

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
}
