import CoreGraphics
import Foundation
import XCTest

final class VideoPosterSizeTests: XCTestCase {
  /// The backend refuses a larger poster: `VIDEO_LIMITS.posterBytes` in packages/core.
  private let limit = 512 * 1024

  func testTheLargestPosterFitsTheLimit() throws {
    let edge = SharedCopies.thumbEdge
    // Every colour of every pixel fully on or off: nothing compresses worse.
    var state: UInt64 = 1
    var bytes = [UInt8](repeating: 255, count: edge * edge * 4)
    for index in bytes.indices where index % 4 != 3 {
      state = state &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
      bytes[index] = state >> 63 == 0 ? 0 : 255
    }
    let provider = try XCTUnwrap(CGDataProvider(data: Data(bytes) as CFData))
    let noise = try XCTUnwrap(
      CGImage(
        width: edge, height: edge, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: edge * 4,
        space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue),
        provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent))
    let file = FileManager.default.temporaryDirectory
      .appendingPathComponent("\(UUID().uuidString).jpg")
    defer { try? FileManager.default.removeItem(at: file) }
    try VideoPoster.save(noise, to: file)
    let size = try Data(contentsOf: file).count
    print("VIDEO poster of noise: \(size) bytes")
    XCTAssertGreaterThan(size, 0)
    XCTAssertLessThanOrEqual(size, limit)
  }
}
