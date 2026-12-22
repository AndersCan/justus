import AVFoundation
import ImageIO
import UniformTypeIdentifiers

/// The still that stands for a video before it plays, taken from the shrunk
/// file so the two cannot disagree.
enum VideoPoster {
  static func write(from video: URL, to file: URL) async throws {
    let asset = AVURLAsset(url: video)
    let seconds = try await asset.load(.duration).seconds
    let generator = AVAssetImageGenerator(asset: asset)
    generator.appliesPreferredTrackTransform = true
    generator.maximumSize = CGSize(width: SharedCopies.thumbEdge, height: SharedCopies.thumbEdge)
    generator.requestedTimeToleranceBefore = .zero
    generator.requestedTimeToleranceAfter = CMTime(value: 1, timescale: 10)
    // Many clips fade in: look up to a second ahead for a frame with something on it.
    var first: CGImage?
    for tenth in 0...10 where tenth == 0 || Double(tenth) / 10 < seconds {
      let time = CMTime(value: Int64(tenth), timescale: 10)
      guard let image = try? await generator.image(at: time).image else { continue }
      first = first ?? image
      if !isBlack(image) { return try save(image, to: file) }
    }
    guard let first else { throw VideoFailure(.failed, "no poster frame") }
    try save(first, to: file)
  }

  private static func isBlack(_ image: CGImage) -> Bool {
    let edge = 16
    guard
      let context = CGContext(
        data: nil, width: edge, height: edge, bitsPerComponent: 8, bytesPerRow: edge,
        space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)
    else { return false }
    context.interpolationQuality = .medium
    context.draw(image, in: CGRect(x: 0, y: 0, width: edge, height: edge))
    guard let data = context.data else { return false }
    let grey = UnsafeRawBufferPointer(start: data, count: edge * edge)
    return grey.reduce(0) { $0 + Int($1) } < 12 * edge * edge
  }

  private static func save(_ image: CGImage, to file: URL) throws {
    guard
      let target = CGImageDestinationCreateWithURL(
        file as CFURL, UTType.jpeg.identifier as CFString, 1, nil)
    else { throw VideoFailure(.failed, "poster file") }
    CGImageDestinationAddImage(
      target, image,
      [kCGImageDestinationLossyCompressionQuality: SharedCopies.thumbQuality] as CFDictionary)
    guard CGImageDestinationFinalize(target) else { throw VideoFailure(.failed, "poster write") }
  }
}
