import XCTest

final class SharedCopiesTests: XCTestCase {
  func testAFileImageIOCannotReadGivesNoCopies() throws {
    let dir = FileManager.default.temporaryDirectory
      .appendingPathComponent(UUID().uuidString, isDirectory: true)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: dir) }
    let original = dir.appendingPathComponent("junk.jpg")
    try Data("not a picture".utf8).write(to: original)
    XCTAssertNil(SharedCopies.make(from: original, in: dir))
  }
}
