import XCTest

final class OriginalStagingTests: XCTestCase {
  private var root: URL!
  private var originals: URL!

  override func setUpWithError() throws {
    root = FileManager.default.temporaryDirectory.appendingPathComponent(
      UUID().uuidString, isDirectory: true)
    originals = root.appendingPathComponent("originals", isDirectory: true)
    try FileManager.default.createDirectory(at: originals, withIntermediateDirectories: true)
  }

  override func tearDown() {
    try? FileManager.default.removeItem(at: root)
  }

  private func picked(_ bytes: Data, name: String) throws -> URL {
    let file = root.appendingPathComponent(name)
    try bytes.write(to: file)
    return file
  }

  func testAPickedPhotoKeepsItsBytes() throws {
    let file = try picked(HdrPictures.photo, name: "IMG_1.heic")
    guard case .file(let staged) = OriginalStaging.take(file, into: originals, free: nil) else {
      return XCTFail("not staged")
    }
    XCTAssertEqual(try Data(contentsOf: staged), HdrPictures.photo)
    XCTAssertEqual(staged.pathExtension, "bin")
    let item = OriginalStaging.item(staged, name: "IMG_1")
    XCTAssertEqual(item["path"] as? String, staged.path)
    XCTAssertEqual(item["name"] as? String, "IMG_1")
    XCTAssertEqual(item["untouched"] as? Bool, true)
    XCTAssertNil(item["original"])
    let thumb = try XCTUnwrap(item["thumb"] as? String)
    XCTAssertTrue(FileManager.default.fileExists(atPath: thumb))
    XCTAssertEqual(try Data(contentsOf: staged), HdrPictures.photo)
  }

  func testAHeicGetsAGridPictureUnderANameWithoutItsFormat() throws {
    let file = try picked(HdrPictures.isoHeic, name: "IMG_2.heic")
    guard case .file(let staged) = OriginalStaging.take(file, into: originals, free: nil) else {
      return XCTFail("not staged")
    }
    XCTAssertNotNil(OriginalStaging.item(staged, name: "IMG_2")["thumb"])
  }

  func testAPhotoThisPhoneCannotOpenIsKeptWithoutAGridPicture() throws {
    let file = try picked(Data("not a picture".utf8), name: "raw.dng")
    guard case .file(let staged) = OriginalStaging.take(file, into: originals, free: nil) else {
      return XCTFail("not staged")
    }
    XCTAssertEqual(staged.pathExtension, "bin")
    let item = OriginalStaging.item(staged, name: nil)
    XCTAssertEqual(item["path"] as? String, staged.path)
    XCTAssertNil(item["thumb"])
  }

  func testATooLargePhotoOrAFullPhoneStagesNothing() throws {
    let large = try picked(Data(), name: "large.jpg")
    let handle = try FileHandle(forWritingTo: large)
    try handle.truncate(atOffset: UInt64(OriginalLimit.maxBytes) + 1)
    try handle.close()
    XCTAssertEqual(OriginalStaging.take(large, into: originals, free: nil), .tooLarge)
    let small = try picked(HdrPictures.photo, name: "small.jpg")
    XCTAssertEqual(OriginalStaging.take(small, into: originals, free: 1000), .noSpace)
    XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: originals.path), [])
  }
}
