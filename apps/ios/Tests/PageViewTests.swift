import WebKit
import XCTest

@MainActor
final class PageViewTests: XCTestCase {
  private let window = UIWindow(frame: UIScreen.main.bounds)
  private lazy var page = PageView(frame: window.bounds, configuration: WKWebViewConfiguration())

  override func setUp() async throws {
    window.addSubview(page)
  }

  /// Tells of a keyboard as the system does: where it will be on the screen.
  private func keyboardMoves(_ name: Notification.Name, top: CGFloat) {
    let end = CGRect(x: 0, y: top, width: window.bounds.width, height: 300)
    NotificationCenter.default.post(
      name: name, object: nil, userInfo: [UIResponder.keyboardFrameEndUserInfoKey: end])
  }

  func testTheKeyboardIsBottomSafeAreaWhileItIsOpen() {
    let height = window.bounds.height
    let closed = page.safeAreaInsets.bottom
    keyboardMoves(UIResponder.keyboardWillChangeFrameNotification, top: height - 300)
    XCTAssertEqual(page.safeAreaInsets.bottom, 300)
    keyboardMoves(UIResponder.keyboardWillChangeFrameNotification, top: height)
    XCTAssertEqual(page.safeAreaInsets.bottom, closed)
  }

  func testABarThatComesAfterTheKeysCountsToo() {
    let height = window.bounds.height
    keyboardMoves(UIResponder.keyboardWillChangeFrameNotification, top: height - 230)
    keyboardMoves(UIResponder.keyboardDidShowNotification, top: height - 300)
    XCTAssertEqual(page.safeAreaInsets.bottom, 300)
  }

  /// The system tells of the keyboard before the page has turned, and again after it.
  func testAfterTurningThePhoneTheKeyboardIsMeasuredOnThePageAsItLiesNow() {
    let height = window.bounds.height
    keyboardMoves(UIResponder.keyboardWillChangeFrameNotification, top: height - 300)
    page.frame = CGRect(x: 0, y: 0, width: height, height: window.bounds.width)
    keyboardMoves(UIResponder.keyboardDidChangeFrameNotification, top: window.bounds.width - 200)
    XCTAssertEqual(page.safeAreaInsets.bottom, 200)
  }
}
