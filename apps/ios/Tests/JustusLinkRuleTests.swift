import XCTest

final class JustusLinkRuleTests: XCTestCase {
  private func join(_ string: String) -> String? {
    justusJoinLink(URL(string: string)!)
  }

  func testCustomSchemeJoinAccepted() {
    XCTAssertEqual(join("justus://join?k=abc"), "justus://join?k=abc")
  }

  func testWebJoinAccepted() {
    XCTAssertEqual(join("https://anderscan.github.io/justus/join/#abc"), "https://anderscan.github.io/justus/join/#abc")
    XCTAssertEqual(join("https://anderscan.github.io/justus/join#abc"), "https://anderscan.github.io/justus/join#abc")
  }

  func testFragmentKeptUnchanged() {
    XCTAssertEqual(join("https://anderscan.github.io/justus/join/#k=AbC/+x&y"), "https://anderscan.github.io/justus/join/#k=AbC/+x&y")
  }

  func testHttpRefused() {
    XCTAssertNil(join("http://anderscan.github.io/justus/join/#abc"))
  }

  func testOtherHostRefused() {
    XCTAssertNil(join("https://example.com/justus/join/#abc"))
  }

  func testLookalikeHostRefused() {
    XCTAssertNil(join("https://anderscan.github.io.evil.com/justus/join/#abc"))
  }

  func testUserInfoTrickRefused() {
    XCTAssertNil(join("https://anderscan.github.io@evil.com/justus/join/#abc"))
    XCTAssertNil(join("https://anderscan.github.io:x@evil.com/justus/join/#abc"))
  }

  func testPortRefused() {
    XCTAssertNil(join("https://anderscan.github.io:443/justus/join/#abc"))
  }

  func testOtherPathRefused() {
    XCTAssertNil(join("https://anderscan.github.io/justus/pr/1/join/#abc"))
    XCTAssertNil(join("https://anderscan.github.io/justus/joined#abc"))
  }

  func testSchemeAndHostCaseInsensitive() {
    XCTAssertEqual(join("HTTPS://ANDERSCAN.github.io/justus/join/#abc"), "HTTPS://ANDERSCAN.github.io/justus/join/#abc")
    XCTAssertEqual(join("JUSTUS://Join?k=abc"), "JUSTUS://Join?k=abc")
  }

  func testOtherCustomSchemeHostRefused() {
    XCTAssertNil(join("justus://photos?k=abc"))
  }

  func testSameLinkWithinOneSecondCountsOnce() {
    XCTAssertTrue(isDuplicateJoinLink("justus://join?k=abc", last: ("justus://join?k=abc", 100.0), now: 100.4))
  }

  func testSameLinkLaterCountsAgain() {
    XCTAssertFalse(isDuplicateJoinLink("justus://join?k=abc", last: ("justus://join?k=abc", 100.0), now: 102.0))
  }

  func testDifferentLinkWithinOneSecondCounts() {
    XCTAssertFalse(isDuplicateJoinLink("justus://join?k=other", last: ("justus://join?k=abc", 100.0), now: 100.1))
  }

  func testFirstLinkCounts() {
    XCTAssertFalse(isDuplicateJoinLink("justus://join?k=abc", last: nil, now: 100.0))
  }
}
