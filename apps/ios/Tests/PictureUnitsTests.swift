import XCTest

final class PictureUnitsTests: XCTestCase {
  private let text: [UInt8] = [0, 0, 0, 4, 6, 5, 65, 66]
  private let slice: [UInt8] = [0, 0, 0, 3, 0x65, 1, 2]
  private let parameters: [UInt8] = [0, 0, 0, 2, 0x67, 9]

  func testTextIsLeftOutAndThePictureStays() {
    let frame = Data(parameters + text + slice + text)
    XCTAssertEqual(PictureUnits.only(in: frame, lengthBytes: 4), Data(parameters + slice))
  }

  func testAFrameWithoutTextIsUnchanged() {
    let frame = Data(parameters + slice)
    XCTAssertEqual(PictureUnits.only(in: frame, lengthBytes: 4), frame)
  }

  func testShortLengthsAreRead() {
    let frame = Data([0, 2, 6, 5, 0, 2, 0x41, 7])
    XCTAssertEqual(PictureUnits.only(in: frame, lengthBytes: 2), Data([0, 2, 0x41, 7]))
  }

  func testACutOffFrameIsRefused() {
    XCTAssertNil(PictureUnits.only(in: Data(slice.dropLast()), lengthBytes: 4))
    XCTAssertNil(PictureUnits.only(in: Data([0, 0]), lengthBytes: 4))
  }
}
