import XCTest

final class KeyboardRuleTests: XCTestCase {
  private let page = CGRect(x: 0, y: 0, width: 402, height: 874)

  private func covered(y: CGFloat, height: CGFloat) -> CGFloat {
    coveredHeight(of: page, by: CGRect(x: 0, y: y, width: 402, height: height))
  }

  func testAnOpenKeyboardCoversThePageFromItsTopDown() {
    XCTAssertEqual(covered(y: 478, height: 396), 396)
  }

  func testOnlyTheBarOfAHardwareKeyboardCounts() {
    XCTAssertEqual(covered(y: 805, height: 396), 69)
  }

  func testAKeyboardThatIsAwayCoversNothing() {
    XCTAssertEqual(covered(y: 874, height: 396), 0)
    XCTAssertEqual(coveredHeight(of: page, by: .zero), 0)
  }
}
