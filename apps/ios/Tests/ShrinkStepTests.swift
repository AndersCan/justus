import XCTest

final class ShrinkStepTests: XCTestCase {
  func testAVideoAskedForAgainTakesUpItsJobAndAnotherOneIsRefused() {
    XCTAssertEqual(
      [nil, "a", "b"].map { shrinkStep(id: "a", runningId: $0) }, [.start, .takeUp, .refuse])
  }
}
