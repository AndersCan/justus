import XCTest

final class SavedLogsTests: XCTestCase {
  private var cache: URL!

  override func setUpWithError() throws {
    cache = FileManager.default.temporaryDirectory.appendingPathComponent(
      "logs-\(UUID().uuidString)", isDirectory: true)
    let folder = cache.appendingPathComponent("saved-logs", isDirectory: true)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    try Data("a line".utf8).write(to: folder.appendingPathComponent("justus-logs-2026-12-24.txt"))
    try Data("secret".utf8).write(to: cache.appendingPathComponent("justus-logs-1.txt"))
  }

  override func tearDown() {
    try? FileManager.default.removeItem(at: cache)
    super.tearDown()
  }

  func testFindsTheFileTheWorkletSaved() throws {
    let file = try XCTUnwrap(savedLogs(named: "justus-logs-2026-12-24.txt", in: cache))
    XCTAssertEqual(try String(contentsOf: file, encoding: .utf8), "a line")
  }

  func testGivesNoOtherFile() {
    let names = [
      "../justus-logs-1.txt", "justus-logs-1.txt", "justus-logs-2026-12-24.txt/..", "handoff.json", "",
      "justus-logs-2026-12-24.txt\n",
    ]
    for name in names { XCTAssertNil(savedLogs(named: name, in: cache), name) }
  }
}
