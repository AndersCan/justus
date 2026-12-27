import XCTest

final class PickedReplyTests: XCTestCase {
  func testMixedPickKeepsPickedOrderAndTagsEachKind() {
    let reply = PickedReply.make([
      .photo(["path": "/a.jpg"]),
      .video(["id": "v1", "name": "clip.mov"]),
      .photo(["path": "/b.jpg"]),
    ])
    let items = reply["items"] as? [[String: Any]]
    XCTAssertEqual(items?.count, 3)
    XCTAssertEqual(items?[0]["kind"] as? String, "photo")
    XCTAssertEqual(items?[0]["path"] as? String, "/a.jpg")
    XCTAssertEqual(items?[1]["kind"] as? String, "video")
    XCTAssertEqual(items?[1]["id"] as? String, "v1")
    XCTAssertEqual(items?[2]["path"] as? String, "/b.jpg")
    XCTAssertNil(reply["skipped"])
  }

  func testAFailedPhotoIsCountedAndLeftOut() {
    let reply = PickedReply.make([.photo(nil), .photo(["path": "/a.jpg"]), .photo(nil)])
    let items = reply["items"] as? [[String: Any]]
    XCTAssertEqual(items?.count, 1)
    XCTAssertEqual(items?.first?["path"] as? String, "/a.jpg")
    XCTAssertEqual(reply["skipped"] as? Int, 2)
  }

  func testAFailedVideoStaysAsAnItem() {
    let reply = PickedReply.make([.video(["id": "v1", "name": "x.mov", "error": "unreadable"])])
    let items = reply["items"] as? [[String: Any]]
    XCTAssertEqual(items?.count, 1)
    XCTAssertEqual(items?.first?["kind"] as? String, "video")
    XCTAssertEqual(items?.first?["error"] as? String, "unreadable")
    XCTAssertNil(reply["skipped"])
  }

  func testOriginalsThatWereNotStagedAreCountedByReason() {
    let reply = PickedReply.make([.tooLarge, .photo(["path": "/a.jpg"]), .noSpace, .noSpace])
    XCTAssertEqual((reply["items"] as? [[String: Any]])?.count, 1)
    XCTAssertEqual(reply["tooLarge"] as? Int, 1)
    XCTAssertEqual(reply["noSpace"] as? Int, 2)
    XCTAssertNil(reply["skipped"])
  }

  func testAnEmptyPickGivesNoItemsAndNoSkipped() {
    let reply = PickedReply.make([])
    XCTAssertEqual((reply["items"] as? [[String: Any]])?.count, 0)
    XCTAssertNil(reply["skipped"])
    XCTAssertNil(reply["tooLarge"])
    XCTAssertNil(reply["noSpace"])
  }
}
