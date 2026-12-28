import ImageIO
import XCTest

final class JpegConversionTests: XCTestCase {
  private var dir: URL!
  private var out: URL { dir.appendingPathComponent("out.jpg") }

  override func setUpWithError() throws {
    dir = FileManager.default.temporaryDirectory.appendingPathComponent(
      UUID().uuidString, isDirectory: true)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
  }

  override func tearDown() {
    try? FileManager.default.removeItem(at: dir)
  }

  private func convert(_ photo: Data, hdr: Bool, deadline: Date = .distantFuture) throws -> Data {
    let source = dir.appendingPathComponent("photo")
    try photo.write(to: source)
    try JpegConversion.make(from: source, to: out, hdr: hdr, deadline: deadline)
    return try Data(contentsOf: out)
  }

  /// How bright the middle of each quarter is, from the top left.
  private func quarters(_ jpeg: Data) throws -> [UInt8] {
    let source = try XCTUnwrap(CGImageSourceCreateWithData(jpeg as CFData, nil))
    let image = try XCTUnwrap(CGImageSourceCreateImageAtIndex(source, 0, nil))
    XCTAssertEqual(image.height * 3, image.width * 4, "not upright")
    var pixels = [UInt8](repeating: 0, count: image.width * image.height)
    let context = try XCTUnwrap(
      CGContext(
        data: &pixels, width: image.width, height: image.height, bitsPerComponent: 8,
        bytesPerRow: image.width, space: CGColorSpaceCreateDeviceGray(),
        bitmapInfo: CGImageAlphaInfo.none.rawValue))
    context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
    context.flush()
    return [(1, 1), (3, 1), (1, 3), (3, 3)].map { x, y in
      pixels[image.height * y / 4 * image.width + image.width * x / 4]
    }
  }

  /// White is at the bottom right as stored, so at the bottom left once upright.
  private func assertUpright(_ jpeg: Data, file: StaticString = #filePath, line: UInt = #line)
    throws
  {
    let seen = try quarters(jpeg)
    XCTAssertEqual(seen.firstIndex(of: seen.max()!), 2, "\(seen)", file: file, line: line)
  }

  func testAnIsoLayerIsKeptAndBothPicturesAreUpright() throws {
    guard #available(iOS 18.0, *) else { throw XCTSkip("no ISO layers before iOS 18") }
    let made = try convert(HdrPictures.isoHeic, hdr: true)
    let layer = try XCTUnwrap(HdrJpeg.layer(of: made))
    XCTAssertEqual(layer.numbers.iso, HdrPictures.numbers)
    try assertUpright(made)
    try assertUpright(layer.map)
    XCTAssertNil(made.range(of: Data("Exif".utf8)))
  }

  func testApplesOwnLayerIsRewritten() throws {
    let made = try convert(HdrPictures.appleHeic, hdr: true)
    let layer = try XCTUnwrap(HdrJpeg.layer(of: made))
    XCTAssertEqual(layer.numbers.headroom, 2.65, accuracy: 1e-6)
    try assertUpright(made)
    try assertUpright(layer.map)
    XCTAssertNil(made.range(of: Data("Exif".utf8)))
  }

  func testWithoutAskingForHdrThereIsOnePlainPicture() throws {
    let made = try convert(HdrPictures.isoHeic, hdr: false)
    XCTAssertEqual(JpegFile(made)?.size, made.count)
    try assertUpright(made)
    XCTAssertNil(made.range(of: Data("Exif".utf8)))
  }

  func testAPhotoWithoutALayerIsRefusedAndLeavesNoFile() throws {
    try Data([1]).write(to: out)
    XCTAssertThrowsError(try convert(HdrPictures.photo, hdr: true)) {
      XCTAssertEqual($0 as? JpegConversion.Refusal, .noLayer("none"))
    }
    XCTAssertFalse(FileManager.default.fileExists(atPath: out.path))
  }

  func testAPhotoFinishedTooLateLeavesNoFile() {
    XCTAssertThrowsError(try convert(HdrPictures.photo, hdr: false, deadline: .distantPast)) {
      XCTAssertEqual($0 as? JpegConversion.Refusal, .late)
    }
    XCTAssertFalse(FileManager.default.fileExists(atPath: out.path))
  }

  func testOnlyAFullPhoneAndALateFinishArePassing() {
    let full = NSError(domain: NSCocoaErrorDomain, code: NSFileWriteOutOfSpaceError)
    XCTAssertTrue(JpegConversion.isPassing(full))
    XCTAssertTrue(JpegConversion.isPassing(JpegConversion.Refusal.late))
    XCTAssertFalse(JpegConversion.isPassing(JpegConversion.Refusal.unreadable))
    XCTAssertFalse(JpegConversion.isPassing(JpegConversion.Refusal.noLayer("none")))
  }

  func testAFileThatIsNoPictureIsRefused() {
    XCTAssertThrowsError(try convert(Data("not a picture".utf8), hdr: false))
    XCTAssertFalse(FileManager.default.fileExists(atPath: out.path))
  }
}
