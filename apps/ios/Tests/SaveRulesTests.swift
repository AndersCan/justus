import Photos
import XCTest

final class SaveRulesTests: XCTestCase {
  private func files(_ names: String...) -> [URL] {
    names.map { URL(fileURLWithPath: "/shared-out/abc-1/\($0)") }
  }

  func testTellsAPhotoFromAVideo() throws {
    let photos = files(
      "justus-a.jpg", "justus-a.jpeg", "justus-a.png", "justus-a.gif", "justus-a.webp", "justus-a.heic",
      "justus-a.avif", "justus-a.dng")
    XCTAssertEqual(try filesForPhotos(photos), photos.map { FileForPhotos(url: $0, type: .photo) })
    let both = try filesForPhotos(files("justus-a.mp4", "justus-b.jpg"))
    XCTAssertEqual(both.map(\.type), [.video, .photo])
  }

  func testLeavesOutAFilePhotosDoesNotTakeAndKeepsTheRest() throws {
    let taken = try filesForPhotos(files("justus-a.bin", "justus-b.jpg", "justus-c.bin", "justus-d.mp4"))
    XCTAssertEqual(taken.map(\.url.lastPathComponent), ["justus-b.jpg", "justus-d.mp4"])
  }

  func testFailsWhenPhotosTakesNoneOfTheFiles() {
    XCTAssertThrowsError(try filesForPhotos(files("justus-a.bin", "justus-b.bin"))) { error in
      XCTAssertEqual(SaveFailure.from(error), .wrongType)
    }
  }

  func testGivesTheCodesThePageKnows() {
    XCTAssertEqual(SaveFailure.notAllowed.code, "SAVE_NOT_ALLOWED")
    XCTAssertEqual(SaveFailure.noSpace.code, "SAVE_NO_SPACE")
    XCTAssertEqual(SaveFailure.wrongType.code, "SAVE_WRONG_TYPE")
  }

  func testReadsNoLeaveFromPhotos() {
    for code in [PHPhotosError.Code.accessUserDenied, .accessRestricted] {
      let error = NSError(domain: PHPhotosErrorDomain, code: code.rawValue)
      XCTAssertEqual(SaveFailure.from(error), .notAllowed)
    }
  }

  func testReadsAFullPhone() {
    let photos = NSError(domain: PHPhotosErrorDomain, code: PHPhotosError.Code.notEnoughSpace.rawValue)
    let disk = NSError(domain: NSPOSIXErrorDomain, code: Int(ENOSPC))
    let below = NSError(
      domain: NSCocoaErrorDomain, code: NSFileWriteUnknownError, userInfo: [NSUnderlyingErrorKey: disk])
    for error in [photos, disk, below] { XCTAssertEqual(SaveFailure.from(error), .noSpace) }
  }

  func testAnyOtherErrorHasNoCodeOfItsOwn() {
    let error = NSError(domain: PHPhotosErrorDomain, code: PHPhotosError.Code.invalidResource.rawValue)
    XCTAssertNil(SaveFailure.from(error).code)
  }
}
