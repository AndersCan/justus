import XCTest

final class OriginalRulesTests: XCTestCase {
  private func box(_ brands: String...) -> Data {
    let body =
      Data("ftyp".utf8) + Data(brands[0].utf8) + Data(count: 4)
      + Data(brands.dropFirst().joined().utf8)
    return Data([0, 0, 0, UInt8(body.count + 4)]) + body
  }

  func testTheExtensionComesFromTheFirstBytes() {
    XCTAssertEqual(photoExtension(HdrPictures.photo), "jpg")
    XCTAssertEqual(photoExtension(HdrPictures.isoHeic), "heic")
    XCTAssertEqual(photoExtension(box("mif1", "heic", "tmap")), "heic")
    XCTAssertEqual(photoExtension(box("hevc", "mif1")), "heic")
    XCTAssertEqual(photoExtension(Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])), "png")
    XCTAssertEqual(photoExtension(Data("RIFF1234WEBPVP8 ".utf8)), "webp")
  }

  func testEverythingElseIsBin() {
    XCTAssertEqual(photoExtension(Data()), "bin")
    XCTAssertEqual(photoExtension(Data([0xFF, 0xD8])), "bin")
    XCTAssertEqual(photoExtension(Data("II*\0".utf8)), "bin")
    XCTAssertEqual(photoExtension(Data("GIF89a".utf8)), "bin")
    XCTAssertEqual(photoExtension(Data("RIFF1234WAVE".utf8)), "bin")
    XCTAssertEqual(photoExtension(box("avif", "mif1")), "bin")
    XCTAssertEqual(photoExtension(box("mif1", "miaf")), "bin")
    XCTAssertEqual(photoExtension(box("mif1") + Data("heic".utf8)), "bin", "past the box")
  }

  func testAPhotoIsTakenUpToTheLimitAndWithSpaceToSpare() {
    XCTAssertEqual(OriginalLimit.check(bytes: 100_000_000, free: nil), .fits)
    XCTAssertEqual(OriginalLimit.check(bytes: 100_000_001, free: nil), .tooLarge)
    XCTAssertEqual(OriginalLimit.check(bytes: 1_000_000, free: 68_108_864), .fits)
    XCTAssertEqual(OriginalLimit.check(bytes: 1_000_001, free: 68_108_864), .noSpace)
  }
}
