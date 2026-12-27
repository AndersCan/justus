import XCTest

final class SharedOutTests: XCTestCase {
  private var cache: URL!

  override func setUpWithError() throws {
    cache = FileManager.default.temporaryDirectory.appendingPathComponent(
      "shared-out-\(UUID().uuidString)", isDirectory: true)
    let folder = cache.appendingPathComponent("shared-out/abc-1", isDirectory: true)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    try Data("a".utf8).write(to: folder.appendingPathComponent("justus-a.jpg"))
    try Data("b".utf8).write(to: folder.appendingPathComponent("justus-b.png"))
    try Data("c".utf8).write(to: folder.appendingPathComponent("justus-c.mp4"))
    try Data("secret".utf8).write(to: cache.appendingPathComponent("justus-a.jpg"))
  }

  override func tearDown() {
    try? FileManager.default.removeItem(at: cache)
    super.tearDown()
  }

  func testGivesTheFilesInTheOrderAsked() throws {
    let files = try XCTUnwrap(
      sharedOut(batch: "abc-1", names: ["justus-c.mp4", "justus-a.jpg"], in: cache))
    XCTAssertEqual(files.map { $0.lastPathComponent }, ["justus-c.mp4", "justus-a.jpg"])
  }

  func testGivesNoFileForABadBatch() {
    let batches = [
      "", "../abc-1", "ABC-1", "abc_1", String(repeating: "a", count: 65), "abc-1\n",
    ]
    for batch in batches {
      XCTAssertNil(sharedOut(batch: batch, names: ["justus-a.jpg"], in: cache), batch)
    }
  }

  func testGivesNoFileForABadName() {
    let names = [
      "../justus-a.jpg", "justus-a.jpg/..", "a.jpg", "justus-A.jpg", "justus-a.jpg\n", "justus-a", "",
    ]
    for name in names {
      XCTAssertNil(sharedOut(batch: "abc-1", names: ["justus-a.jpg", name], in: cache), name)
    }
  }

  func testGivesNothingForAnEmptyList() {
    XCTAssertNil(sharedOut(batch: "abc-1", names: [], in: cache))
  }

  func testGivesNothingForMoreThan200Names() {
    XCTAssertNil(
      sharedOut(batch: "abc-1", names: Array(repeating: "justus-a.jpg", count: 201), in: cache))
  }

  func testGivesNothingWhenAFileIsMissing() {
    XCTAssertNil(sharedOut(batch: "abc-1", names: ["justus-a.jpg", "justus-z.jpg"], in: cache))
  }
}
