import XCTest

final class NavigationRuleTests: XCTestCase {
  private func rule(
    _ string: String?,
    main: Bool = true,
    newWindow: Bool = false,
    link: Bool = false,
    host: String? = "127.0.0.1",
    port: Int? = 5000
  ) -> NavigationRuleResult {
    navigationRule(
      url: string.flatMap { URL(string: $0) },
      isMainFrame: main,
      isNewWindow: newWindow,
      isLinkTap: link,
      allowedHost: host,
      allowedPort: port
    )
  }

  func testSubFrameOwnOriginAllowed() {
    XCTAssertEqual(rule("http://127.0.0.1:5000/assets/app.js", main: false), .allow)
  }

  func testSubFrameOtherOriginCancelled() {
    XCTAssertEqual(rule("https://cdn.example/x.js", main: false), .cancel)
    XCTAssertEqual(rule(nil, main: false), .cancel)
  }

  func testNilURLCancelled() {
    XCTAssertEqual(rule(nil), .cancel)
    XCTAssertEqual(rule(nil, main: false, newWindow: true, link: true), .cancel)
  }

  func testMainFrameOwnOriginAllowed() {
    XCTAssertEqual(rule("http://127.0.0.1:5000/album/1"), .allow)
    XCTAssertEqual(rule("http://127.0.0.1/x", port: 80), .allow)
    XCTAssertEqual(rule("https://127.0.0.1/x", port: 443), .allow)
  }

  func testMainFrameOtherOriginOpensOutside() {
    XCTAssertEqual(rule("http://127.0.0.1:5001/"), .openOutside)
    XCTAssertEqual(rule("https://example.com/terms"), .openOutside)
    XCTAssertEqual(rule("https://example.com/terms", link: true), .openOutside)
  }

  func testMainFrameBeforeHandoffOpensOutside() {
    XCTAssertEqual(rule("http://127.0.0.1:5000/", host: nil, port: nil), .openOutside)
  }

  func testNewWindowWebLinkOpensOutside() {
    XCTAssertEqual(rule("https://example.com/terms", main: false, newWindow: true, link: true), .openOutside)
  }

  func testNewWindowWithoutTapCancelled() {
    XCTAssertEqual(rule("https://example.com/terms", main: false, newWindow: true), .cancel)
  }

  func testNewWindowOwnOriginCancelled() {
    XCTAssertEqual(rule("http://127.0.0.1:5000/", main: false, newWindow: true, link: true), .cancel)
  }

  func testMailtoMainFrame() {
    XCTAssertEqual(rule("mailto:support@example.com"), .cancel)
    XCTAssertEqual(rule("mailto:support@example.com", link: true), .openOutside)
  }

  func testMailtoNewWindow() {
    XCTAssertEqual(rule("mailto:support@example.com", main: false, newWindow: true), .cancel)
    XCTAssertEqual(rule("mailto:support@example.com", main: false, newWindow: true, link: true), .openOutside)
  }

  func testOtherSchemesCancelled() {
    XCTAssertEqual(rule("javascript:alert(1)", link: true), .cancel)
    XCTAssertEqual(rule("tel:+15551234567", link: true), .cancel)
    XCTAssertEqual(rule("tel:+15551234567", main: false, newWindow: true, link: true), .cancel)
    XCTAssertEqual(rule("about:blank"), .cancel)
  }

  func testSchemeIsCaseInsensitive() {
    XCTAssertEqual(rule("HTTP://127.0.0.1:5000/x"), .allow)
    XCTAssertEqual(rule("HTTPS://example.com/"), .openOutside)
    XCTAssertEqual(rule("MAILTO:support@example.com", link: true), .openOutside)
  }
}
