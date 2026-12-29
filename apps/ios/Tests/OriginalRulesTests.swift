import XCTest

final class OriginalRulesTests: XCTestCase {
  func testAPhotoIsTakenUpToTheLimitAndWithSpaceToSpare() {
    XCTAssertEqual(OriginalLimit.check(bytes: 100_000_000, free: nil), .fits)
    XCTAssertEqual(OriginalLimit.check(bytes: 100_000_001, free: nil), .tooLarge)
    XCTAssertEqual(OriginalLimit.check(bytes: 1_000_000, free: 68_108_864), .fits)
    XCTAssertEqual(OriginalLimit.check(bytes: 1_000_001, free: 68_108_864), .noSpace)
  }
}
