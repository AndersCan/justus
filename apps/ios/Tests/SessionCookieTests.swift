import XCTest

final class SessionCookieTests: XCTestCase {
  private let now = Date()
  private let origin = URL(string: "http://127.0.0.1:5000")!

  private func cookie(_ setCookie: String) -> HTTPCookie? {
    lastingSessionCookie(headers: ["Set-Cookie": setCookie], origin: origin, now: now)
  }

  func testGivesTheCookieAnEndDateAndChangesNothingElse() throws {
    let kept = try XCTUnwrap(cookie("bare_session_5000=a1; HttpOnly; SameSite=Strict; Path=/"))
    XCTAssertFalse(kept.isSessionOnly)
    XCTAssertGreaterThan(try XCTUnwrap(kept.expiresDate), now)
    XCTAssertEqual(kept.name, "bare_session_5000")
    XCTAssertEqual(kept.value, "a1")
    XCTAssertEqual(kept.domain, "127.0.0.1")
    XCTAssertEqual(kept.path, "/")
    XCTAssertTrue(kept.isHTTPOnly)
    XCTAssertEqual(kept.sameSitePolicy, .sameSiteStrict)
  }

  func testNoSessionInARefusedLogin() {
    XCTAssertNil(lastingSessionCookie(headers: [:], origin: origin, now: now))
    XCTAssertNil(cookie("other=a; Path=/"))
  }

  func testFindsTheCookiesOfEarlierStartsOnly() throws {
    let old = try XCTUnwrap(cookie("bare_session_4999=a; Path=/"))
    let current = try XCTUnwrap(cookie("bare_session_5000=a; Path=/"))
    let other = HTTPCookie(properties: [.name: "other", .value: "a", .domain: "127.0.0.1", .path: "/"])!
    XCTAssertEqual(oldSessionCookies(stored: [old, current, other], current: current), [old])
  }

  func testPageGetsTheCodeOnlyWithoutTheAppsLogin() {
    XCTAssertEqual(pageBootstrap(code: "c1", appLoggedIn: false), ["bootstrap": "c1"])
    XCTAssertEqual(pageBootstrap(code: "c1", appLoggedIn: true), [:])
  }
}
