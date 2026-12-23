import XCTest

final class StallCountTests: XCTestCase {
  func testWorkThatStandsStillIsStalledAtTheLimit() {
    var stall = StallCount(limit: 2)
    XCTAssertEqual([5, 5, 5].map { stall.isStalled(at: $0) }, [false, false, true])
  }

  func testAnyWorkStartsTheCountAgain() {
    var stall = StallCount(limit: 2)
    XCTAssertEqual(
      [5, 5, 6, 6, 6].map { stall.isStalled(at: $0) }, [false, false, false, false, true])
  }
}
