import XCTest

final class SessionCookieTests: XCTestCase {
  private func cookie(_ name: String, _ content: String = "a") -> HTTPCookie {
    HTTPCookie(properties: [.name: name, .value: content, .domain: "127.0.0.1", .path: "/"])!
  }

  private func step(_ stored: [HTTPCookie], remembered: HTTPCookie? = nil) -> SessionCookieStep {
    sessionCookieStep(name: sessionCookieName(port: 5000), stored: stored, remembered: remembered)
  }

  func testWaitsUntilThePageHasLoggedIn() {
    XCTAssertEqual(step([]), .wait)
  }

  func testRemembersTheCookieOfThisPortOnly() {
    let own = cookie("bare_session_5000")
    XCTAssertEqual(step([cookie("bare_session_4999"), own]), .remember(own))
    XCTAssertEqual(step([cookie("bare_session_4999")]), .wait)
  }

  func testPutsALostCookieBack() {
    let own = cookie("bare_session_5000")
    XCTAssertEqual(step([], remembered: own), .putBack(own))
  }

  func testTheStoredCookieWinsOverTheRememberedOne() {
    let newer = cookie("bare_session_5000", "b")
    XCTAssertEqual(step([newer], remembered: cookie("bare_session_5000")), .remember(newer))
  }
}
