import XCTest

final class NetworkRuleTests: XCTestCase {
  func testReading() {
    XCTAssertEqual(mobileDataReading(satisfied: true, expensive: true), true)
    XCTAssertEqual(mobileDataReading(satisfied: true, expensive: false), false)
    XCTAssertNil(mobileDataReading(satisfied: false, expensive: true))
  }

  func testAnswerBeforeReading() {
    XCTAssertTrue(mobileDataAnswer(reading: nil))
    XCTAssertFalse(mobileDataAnswer(reading: false))
  }

  func testTellOnlyChanges() {
    var rule = TellRule()
    XCTAssertTrue(rule.changed(true))
    XCTAssertFalse(rule.changed(true))
    XCTAssertTrue(rule.changed(false))
  }

  func testAnsweredCountsAsTold() {
    var rule = TellRule()
    rule.answered(true)
    XCTAssertFalse(rule.changed(true))
    XCTAssertTrue(rule.changed(false))
  }
}
