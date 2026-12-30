import XCTest

final class KeyboardRuleTests: XCTestCase {
  private let page = CGRect(x: 0, y: 0, width: 402, height: 874)

  private func covered(y: CGFloat, height: CGFloat, barY: CGFloat? = nil) -> CGFloat {
    let bar = barY.map { CGRect(x: 0, y: $0, width: 402, height: 68) }
    return coveredHeight(of: page, by: CGRect(x: 0, y: y, width: 402, height: height), bar: bar)
  }

  func testAnOpenKeyboardCoversThePageFromItsTopDown() {
    XCTAssertEqual(covered(y: 478, height: 396), 396)
  }

  func testTheBarAboveTheKeysCountsOnce() {
    XCTAssertEqual(covered(y: 546, height: 328, barY: 478), 396)
    XCTAssertEqual(covered(y: 478, height: 396, barY: 478), 396)
  }

  func testABarThatHasNotMovedYetDoesNotCount() {
    XCTAssertEqual(covered(y: 546, height: 328, barY: 400), 328)
    XCTAssertEqual(covered(y: 874, height: 396, barY: 478), 0)
  }

  func testOnlyTheBarOfAHardwareKeyboardCounts() {
    XCTAssertEqual(covered(y: 805, height: 396), 69)
  }

  func testAKeyboardThatIsAwayCoversNothing() {
    XCTAssertEqual(covered(y: 874, height: 396), 0)
    XCTAssertEqual(coveredHeight(of: page, by: .zero, bar: nil), 0)
  }
}
