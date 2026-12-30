import UIKit
import XCTest

@MainActor
final class ScreenshotBlockTests: XCTestCase {
  func testUnblockOnAFreshLayerMakesNoField() {
    let block = ScreenshotBlock()
    XCTAssertFalse(block.set(UIView().layer, blocked: false))
    XCTAssertNil(block.field)
  }

  func testBlockThenUnblockLeavesTheLayerInItsPlace() throws {
    let block = try blockWithCanvas()
    let page = PageInParent()
    XCTAssertTrue(block.set(page.layer, blocked: true))
    page.assertUnmoved()
    XCTAssertFalse(block.set(page.layer, blocked: false))
    page.assertUnmoved()
  }

  func testBlockingTwiceIsSafe() throws {
    let block = try blockWithCanvas()
    let page = PageInParent()
    XCTAssertTrue(block.set(page.layer, blocked: true))
    XCTAssertTrue(block.set(page.layer, blocked: true))
    page.assertUnmoved()
    XCTAssertFalse(block.set(page.layer, blocked: false))
  }

  func testANewLayerStartsUnblocked() throws {
    let block = try blockWithCanvas()
    let old = PageInParent()
    let new = PageInParent()
    XCTAssertTrue(block.set(old.layer, blocked: true))
    XCTAssertFalse(block.set(new.layer, blocked: false))
    XCTAssertTrue(block.set(new.layer, blocked: true))
    new.assertUnmoved()
    XCTAssertFalse(block.set(old.layer, blocked: false))
  }

  private func blockWithCanvas() throws -> ScreenshotBlock {
    let block = ScreenshotBlock()
    let version = UIDevice.current.systemVersion
    let hasCanvas = block.canvas() != nil
    try XCTSkipUnless(
      hasCanvas,
      "iOS \(version) has no text field canvas that takes a layer, so nothing is blocked here")
    return block
  }
}

/// A view in another one, as the web view is in the app.
@MainActor
private struct PageInParent {
  private let parent = UIView()
  private let view = UIView()
  var layer: CALayer { view.layer }

  init() { parent.addSubview(view) }

  func assertUnmoved(file: StaticString = #filePath, line: UInt = #line) {
    XCTAssertTrue((layer.delegate as AnyObject?) === view, "delegate", file: file, line: line)
    XCTAssertTrue(layer.superlayer === parent.layer, "superlayer", file: file, line: line)
  }
}
