import XCTest

final class GrayMapTests: XCTestCase {
  func testEachOrientationIsTurnedUpright() {
    let stored = GrayMap(width: 3, height: 2, pixels: [0, 1, 2, 3, 4, 5])
    // From Pillow's `exif_transpose`.
    let shown: [(Int, [UInt8])] = [
      (1, [0, 1, 2, 3, 4, 5]), (2, [2, 1, 0, 5, 4, 3]), (3, [5, 4, 3, 2, 1, 0]),
      (4, [3, 4, 5, 0, 1, 2]), (5, [0, 3, 1, 4, 2, 5]), (6, [3, 0, 4, 1, 5, 2]),
      (7, [5, 2, 4, 1, 3, 0]), (8, [2, 5, 1, 4, 0, 3]),
    ]
    for (orientation, pixels) in shown {
      let size = orientation < 5 ? (3, 2) : (2, 3)
      XCTAssertEqual(
        stored.upright(orientation), GrayMap(width: size.0, height: size.1, pixels: pixels),
        "orientation \(orientation)")
    }
  }

  func testGapsBetweenRowsAreLeftOut() {
    let map = GrayMap(Data([1, 2, 9, 3, 4]), width: 2, height: 2, bytesPerRow: 3)
    XCTAssertEqual(map?.pixels, [1, 2, 3, 4])
  }

  func testTooFewBytesAreRefused() {
    XCTAssertNil(GrayMap(Data([1, 2, 9, 3]), width: 2, height: 2, bytesPerRow: 3))
    XCTAssertNil(GrayMap(Data([1, 2]), width: 2, height: 1, bytesPerRow: 1))
    XCTAssertNil(GrayMap(Data(), width: 0, height: 0, bytesPerRow: 0))
  }

  func testRoundingAloneIsFlat() {
    XCTAssertTrue(GrayMap(width: 2, height: 1, pixels: [100, 103]).isFlat)
    XCTAssertFalse(GrayMap(width: 2, height: 1, pixels: [100, 104]).isFlat)
    XCTAssertTrue(GrayMap(width: 0, height: 0, pixels: []).isFlat)
  }
}
