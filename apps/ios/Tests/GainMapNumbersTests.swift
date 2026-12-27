import XCTest

final class GainMapNumbersTests: XCTestCase {
  private func changed(_ offset: Int, _ bytes: [UInt8]) -> GainMapNumbers? {
    var iso = HdrPictures.numbers
    iso.replaceSubrange(offset..<offset + bytes.count, with: bytes)
    return GainMapNumbers(iso: iso)
  }

  func testReadsTheNumbersOfAnIPhonePhoto() throws {
    let read = try XCTUnwrap(ToneMapItem.numbers(in: HdrPictures.isoHeic))
    XCTAssertEqual(read.iso, HdrPictures.numbers)
    XCTAssertEqual(read.baseHeadroom, 0)
    XCTAssertEqual(read.headroom, 1.4694600105285645)
    XCTAssertEqual(read.min, -0.18212899565696716)
    XCTAssertEqual(read.max, 1.4694600105285645)
    XCTAssertEqual(read.gamma, 0.7617189884185791)
    XCTAssertEqual(read.baseOffset, 9.999610483646393e-06)
    XCTAssertEqual(read.offset, 9.999610483646393e-06)
  }

  func testNumbersThatCannotBeUsedAreRefused() {
    XCTAssertNil(changed(0, [0, 1]), "newer version")
    XCTAssertNil(changed(4, [0xC0]), "colour layer")
    XCTAssertNil(changed(9, [0, 0, 0, 0]), "divided by zero")
    XCTAssertNil(changed(13, [0, 0, 0, 0]), "no headroom")
    XCTAssertNil(changed(29, [0x80, 0, 0, 0]), "most below least")
    XCTAssertNil(changed(37, [0, 0, 0, 0]), "gamma zero")
    XCTAssertNil(GainMapNumbers(iso: HdrPictures.numbers.dropLast()))
  }

  func testADamagedHeicGivesNoNumbersAndNoCrash() {
    XCTAssertNil(ToneMapItem.numbers(in: HdrPictures.photo))
    XCTAssertNil(ToneMapItem.numbers(in: HdrPictures.appleHeic))
    let heic = HdrPictures.isoHeic
    for at in 0..<800 {
      _ = ToneMapItem.numbers(in: heic.prefix(at))
      var damaged = heic
      damaged[at] = 0xFF
      _ = ToneMapItem.numbers(in: damaged)
    }
  }

  func testAppleHeadroomFollowsThePublishedFormula() {
    for (maker33, maker48, stops) in [
      (0.5, 0.005, 1.7), (0.5, 0.5, 1.5505), (1, 0.005, 2.65), (1.2, 0.5, 2.1515), (1, 9, 0),
    ] {
      XCTAssertEqual(
        AppleGainMap.stops(maker33: maker33, maker48: maker48), stops, accuracy: 1e-12)
    }
  }

  func testAppleLayerValuesBecomeLogarithms() {
    let table = AppleGainMap.isoValues(stops: 2.65)
    XCTAssertEqual(table.count, 256)
    XCTAssertEqual(
      [0, 10, 20, 21, 64, 128, 200, 254, 255].map { table[$0] },
      [0, 6, 12, 13, 48, 120, 201, 254, 255])
  }

  func testStopsMakeAnEvenLayer() throws {
    let made = try XCTUnwrap(GainMapNumbers(stops: 2.65))
    XCTAssertEqual(made.iso.count, GainMapNumbers.isoSize)
    XCTAssertEqual([made.baseHeadroom, made.min, made.baseOffset, made.offset], [0, 0, 0, 0])
    XCTAssertEqual([made.headroom, made.max, made.gamma], [2.65, 2.65, 1])
    XCTAssertNil(GainMapNumbers(stops: 0))
  }
}
