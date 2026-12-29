import Photos
import XCTest

final class SaveRulesTests: XCTestCase {
  private func files(_ names: String...) -> [URL] {
    names.map { URL(fileURLWithPath: "/shared-out/abc-1/\($0)") }
  }

  func testTellsAPhotoFromAVideo() throws {
    let photos = files(
      "justus-a.jpg", "justus-a.jpeg", "justus-a.png", "justus-a.gif", "justus-a.webp", "justus-a.heic")
    XCTAssertEqual(try savedResourceTypes(photos), Array(repeating: .photo, count: 6))
    XCTAssertEqual(try savedResourceTypes(files("justus-a.mp4", "justus-b.jpg")), [.video, .photo])
  }

  func testRefusesTheWholeSaveForAFilePhotosDoesNotTake() {
    XCTAssertThrowsError(try savedResourceTypes(files("justus-a.jpg", "justus-b.bin"))) { error in
      XCTAssertEqual(error as? SaveFailure, .other("Photos does not take a .bin file"))
      XCTAssertNil(SaveFailure.from(error).code)
    }
  }

  func testGivesTheCodesThePageKnows() {
    XCTAssertEqual(SaveFailure.notAllowed.code, "SAVE_NOT_ALLOWED")
    XCTAssertEqual(SaveFailure.noSpace.code, "SAVE_NO_SPACE")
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
