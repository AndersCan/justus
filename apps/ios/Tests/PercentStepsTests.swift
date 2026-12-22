import XCTest

final class PercentStepsTests: XCTestCase {
  func testWholeRisingPercentsOnly() {
    var steps = PercentSteps()
    let fractions: [Double] = [0, 0.125, 0.5, 0.5, 0.999, 1]
    let out = fractions.enumerated().map { steps.next(fraction: $1, at: Double($0) * 0.25) }
    XCTAssertEqual(out, [0, 12, 50, nil, 99, 100])
  }

  func testStepsAreAtLeastQuarterSecondApart() {
    var steps = PercentSteps()
    XCTAssertEqual(steps.next(fraction: 0.25, at: 0), 25)
    XCTAssertNil(steps.next(fraction: 0.5, at: 0.24))
    XCTAssertEqual(steps.next(fraction: 0.5, at: 0.25), 50)
  }

  func testSamePercentIsNotRepeated() {
    var steps = PercentSteps()
    XCTAssertEqual(steps.next(fraction: 0.5, at: 0), 50)
    XCTAssertNil(steps.next(fraction: 0.5, at: 1))
    XCTAssertNil(steps.next(fraction: 0.505, at: 2))
  }

  func testNaNAndInfinityAreIgnored() {
    var steps = PercentSteps()
    XCTAssertNil(steps.next(fraction: .nan, at: 0))
    XCTAssertNil(steps.next(fraction: .infinity, at: 0))
    XCTAssertNil(steps.next(fraction: -.infinity, at: 0))
    XCTAssertEqual(steps.next(fraction: 0.5, at: 0), 50)
  }

  func testOverOneClampsToOneHundred() {
    var steps = PercentSteps()
    XCTAssertEqual(steps.next(fraction: 2, at: 0), 100)
    XCTAssertNil(steps.next(fraction: 5, at: 1))
  }
}
