import XCTest

final class HdrJpegTests: XCTestCase {
  private let numbers = GainMapNumbers(iso: HdrPictures.numbers)!

  func testJoinsByteForByteLikeTheReferenceProgram() {
    let joined = HdrJpeg.join(
      base: HdrPictures.photo, map: HdrPictures.layer, numbers: numbers)
    XCTAssertEqual(joined, HdrPictures.joined)
  }

  func testReadsTheLayerBackOutOfAJoinedFile() throws {
    let layer = try XCTUnwrap(HdrJpeg.layer(of: HdrPictures.joined))
    XCTAssertEqual(layer.numbers, numbers)
    XCTAssertTrue(layer.map.starts(with: JpegFile.start))
    XCTAssertEqual(JpegFile(layer.map)?.size, layer.map.count)
  }

  func testAFileWithoutItsWholeLayerHasNone() {
    XCTAssertNil(HdrJpeg.layer(of: HdrPictures.photo))
    XCTAssertNil(HdrJpeg.layer(of: HdrPictures.joined.dropLast()))
    XCTAssertNil(HdrJpeg.layer(of: HdrPictures.joined + Data([0])))
  }

  func testOnlyWhatShowsThePictureIsKept() throws {
    XCTAssertNotNil(HdrPictures.photo.range(of: Data("Exif".utf8)))
    let bare = try XCTUnwrap(JpegFile(HdrPictures.photo)).bare
    XCTAssertEqual(
      JpegFile(bare)?.parts.map(\.marker),
      JpegFile(HdrPictures.photo)?.parts.map(\.marker).filter { ![0xE1, 0xFE].contains($0) })
    XCTAssertEqual(JpegFile(bare)?.profile, JpegFile(HdrPictures.photo)?.profile)
    XCTAssertNil(bare.range(of: Data("Exif".utf8)))
  }

  func testACutOffOrForeignFileIsRefused() {
    for length in 0..<HdrPictures.photo.count {
      XCTAssertNil(JpegFile(HdrPictures.photo.prefix(length)), "\(length) bytes")
    }
    XCTAssertNil(HdrJpeg.join(base: Data("text".utf8), map: HdrPictures.layer, numbers: numbers))
  }
}
