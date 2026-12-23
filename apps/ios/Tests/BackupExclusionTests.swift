import XCTest

final class BackupExclusionTests: XCTestCase {
  private var root: URL!

  override func setUp() {
    super.setUp()
    root = FileManager.default.temporaryDirectory.appendingPathComponent(
      "backup-\(UUID().uuidString)", isDirectory: true)
  }

  override func tearDown() {
    try? FileManager.default.removeItem(at: root)
    super.tearDown()
  }

  private func isExcluded(_ url: URL) throws -> Bool? {
    try url.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup
  }

  func testCacheDirectoryExcludedOnFirstLaunch() throws {
    let cache = root.appendingPathComponent("bare-cache", isDirectory: true)
    try ensureExcludedFromBackup(cache)
    XCTAssertEqual(try isExcluded(cache), true)
  }

  func testCacheDirectoryExcludedAfterSecondLaunch() throws {
    let cache = root.appendingPathComponent("bare-cache", isDirectory: true)
    try ensureExcludedFromBackup(cache)
    let leftover = cache.appendingPathComponent("leftover")
    try Data([1]).write(to: leftover)

    try ensureExcludedFromBackup(cache)

    XCTAssertEqual(try isExcluded(cache), true)
    XCTAssertTrue(FileManager.default.fileExists(atPath: leftover.path))
  }

  func testCacheDirectoryExcludedWhenMadeAgainWhileRunning() throws {
    let cache = root.appendingPathComponent("bare-cache", isDirectory: true)
    try ensureExcludedFromBackup(cache)
    try FileManager.default.removeItem(at: cache)

    try ensureExcludedFromBackup(cache)

    XCTAssertEqual(try isExcluded(cache), true)
  }
}
