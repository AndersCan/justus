import XCTest

final class ConvertRulesTests: XCTestCase {
  private var root: URL!
  private var cache: URL!

  override func setUpWithError() throws {
    root = FileManager.default.temporaryDirectory.appendingPathComponent(
      UUID().uuidString, isDirectory: true)
    cache = root.appendingPathComponent("bare-cache", isDirectory: true)
    try FileManager.default.createDirectory(
      at: cache.appendingPathComponent("made"), withIntermediateDirectories: true)
  }

  override func tearDown() {
    try? FileManager.default.removeItem(at: root)
  }

  private func paths(_ path: String, _ out: String) -> ConvertPaths? {
    ConvertPaths(path: path, out: out, cache: cache)
  }

  func testWaitsWhenThePhoneShouldRest() {
    func later(
      saving: Bool = false, battery: Float = 0.9, charging: Bool = false, inFront: Bool = true,
      memory: Int = 0
    ) -> Bool {
      convertsLater(
        saving: saving, battery: battery, charging: charging, inFront: inFront, memory: memory)
    }
    XCTAssertFalse(later())
    XCTAssertTrue(later(saving: true, charging: true))
    XCTAssertTrue(later(inFront: false))
    XCTAssertTrue(later(battery: 0.19))
    XCTAssertFalse(later(battery: 0.2))
    XCTAssertFalse(later(battery: 0.05, charging: true))
    XCTAssertFalse(later(battery: -1), "a level the system does not know")
    XCTAssertTrue(later(memory: 299_999_999))
    XCTAssertFalse(later(memory: 300_000_000))
  }

  func testPathsInsideTheCacheAreTaken() {
    let found = paths(cache.path + "/a.heic", cache.path + "/made/a.jpg")
    XCTAssertEqual(found?.source.lastPathComponent, "a.heic")
    XCTAssertEqual(found?.out.lastPathComponent, "a.jpg")
  }

  func testEveryOtherPathIsRefused() throws {
    let good = cache.path + "/a.heic"
    for bad in [
      "", "a.jpg", root.path + "/a.jpg", root.path + "/bare-cache-2/a.jpg", cache.path,
      cache.path + "/", cache.path + "/../a.jpg", cache.path + "/made/../../a.jpg",
      cache.path + "/made", good,
    ] {
      XCTAssertNil(paths(good, bad), bad)
    }
    XCTAssertNil(paths(root.path + "/a.heic", cache.path + "/a.jpg"))
  }

  func testALinkOutOfTheCacheIsRefused() throws {
    let files = FileManager.default
    let outside = root.appendingPathComponent("photos", isDirectory: true)
    try files.createDirectory(at: outside, withIntermediateDirectories: true)
    try Data([1]).write(to: outside.appendingPathComponent("a.heic"))
    try files.createSymbolicLink(
      at: cache.appendingPathComponent("folder"), withDestinationURL: outside)
    try files.createSymbolicLink(
      at: cache.appendingPathComponent("file"),
      withDestinationURL: outside.appendingPathComponent("a.heic"))
    XCTAssertNil(paths(cache.path + "/folder/a.heic", cache.path + "/a.jpg"))
    XCTAssertNil(paths(cache.path + "/file", cache.path + "/a.jpg"))
    XCTAssertNil(paths(cache.path + "/a.heic", cache.path + "/folder/new.jpg"))
  }
}
