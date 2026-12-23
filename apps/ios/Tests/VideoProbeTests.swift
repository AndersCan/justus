import AVFoundation
import CryptoKit
import XCTest

final class VideoProbeTests: XCTestCase {
  private var dir = FileManager.default.temporaryDirectory

  override func setUpWithError() throws {
    executionTimeAllowance = 180
    dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
  }

  override func tearDown() {
    try? FileManager.default.removeItem(at: dir)
  }

  func testFactsOfATurnedClip() async throws {
    var spec = ClipSpec()
    spec.turn = 90
    spec.takenAt = "2023-05-01T12:34:56+0200"
    let clip = try await VideoClips.make(spec, in: dir)
    let facts = try await VideoProbe.facts(of: clip)
    let data = try Data(contentsOf: clip)
    XCTAssertEqual([facts.width, facts.height, facts.rotation], [720, 1280, 90])
    XCTAssertEqual(facts.codec, "h264")
    XCTAssertEqual(facts.fps, 30, accuracy: 0.5)
    XCTAssertEqual(facts.durationMs, 2000, accuracy: 100)
    XCTAssertEqual(facts.audioCodec, "aac")
    XCTAssertEqual(facts.audioChannels, 2)
    XCTAssertFalse(facts.hdr)
    XCTAssertFalse(facts.hasTrimEdit)
    XCTAssertEqual(facts.takenAt, "2023-05-01T12:34:56+02:00")
    XCTAssertEqual(facts.bytes, Int64(data.count))
    XCTAssertEqual(
      facts.sha256, SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined())
    XCTAssertEqual(facts.bitrate, data.count * 8 * 1000 / facts.durationMs, accuracy: 1000)
    XCTAssertNotNil(facts.keyframeGapMs)
  }

  func testSilentClipNamesNoSound() async throws {
    var spec = ClipSpec()
    spec.sound = false
    let facts = try await VideoProbe.facts(of: try await VideoClips.make(spec, in: dir))
    XCTAssertNil(facts.audioCodec)
    XCTAssertNil(facts.audioChannels)
  }

  func testHiddenOrSlowedPartsCountAsAnEdit() async throws {
    var spec = ClipSpec()
    spec.seconds = 4
    let clip = try await VideoClips.make(spec, in: dir)
    let second = CMTime(value: 1, timescale: 1)
    let trimmed = try await VideoClips.edited(clip, in: dir) {
      $0.removeTimeRange(CMTimeRange(start: .zero, duration: second))
    }
    let slowed = try await VideoClips.edited(clip, in: dir) {
      $0.scale(
        CMTimeRange(start: second, duration: second),
        toDuration: CMTime(value: 4, timescale: 1))
    }
    let trimmedFacts = try await VideoProbe.facts(of: trimmed)
    let slowedFacts = try await VideoProbe.facts(of: slowed)
    XCTAssertTrue(trimmedFacts.hasTrimEdit)
    XCTAssertTrue(slowedFacts.hasTrimEdit)
  }

  func testPhotoDate() {
    XCTAssertEqual(VideoProbe.photoDate("2023-05-01T12:34:56+0200"), "2023-05-01T12:34:56+02:00")
    XCTAssertEqual(VideoProbe.photoDate("2023-05-01T12:34:56.5-03:30"), "2023-05-01T12:34:56-03:30")
    XCTAssertEqual(VideoProbe.photoDate("2023-05-01T12:34:56Z"), "2023-05-01T12:34:56+00:00")
    XCTAssertEqual(VideoProbe.photoDate("2023-05-01T12:34:56"), "2023-05-01T12:34:56")
    XCTAssertNil(VideoProbe.photoDate("last summer"))
  }

  func testBrokenFileIsUnreadable() async throws {
    let file = dir.appendingPathComponent("broken.mov")
    try Data((0..<50_000).map { _ in UInt8.random(in: 0...255) }).write(to: file)
    do {
      _ = try await VideoProbe.facts(of: file)
      XCTFail("read a broken file")
    } catch {
      let failure = try XCTUnwrap(error as? VideoFailure)
      XCTAssertEqual(failure.code, .unreadable, failure.detail)
    }
  }

  func testEncoderAnswers() {
    let can = VideoProbe.canEncode
    print("MEASURE canEncode 720 \(can.short720) 1080 \(can.short1080)")
    XCTAssertTrue(can.short720)
  }

  func testStoreKeepsToItsFolders() throws {
    let root = dir.appendingPathComponent("videos")
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    try Data([1]).write(to: root.appendingPathComponent("leftover"))
    let store = try VideoStore.fresh(at: root)
    XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: root.path), [])
    let values = try URL(fileURLWithPath: root.path).resourceValues(forKeys: [.isExcludedFromBackupKey])
    XCTAssertEqual(values.isExcludedFromBackup, true)
    XCTAssertNil(store.folder(for: "../x"))
    XCTAssertNil(store.folder(for: ""))

    let id = UUID().uuidString
    let picked = dir.appendingPathComponent("picked.mov")
    try Data([1, 2, 3]).write(to: picked)
    let source = try store.stage(picked, id: id)
    try Data([4]).write(to: source.deletingLastPathComponent().appendingPathComponent("output.mp4"))
    store.removeOutput(id)
    XCTAssertEqual(
      try FileManager.default.contentsOfDirectory(
        atPath: source.deletingLastPathComponent().path), ["source.mov"])
    XCTAssertEqual(store.source(for: id)?.lastPathComponent, "source.mov")
    XCTAssertEqual(store.ids, [id])
    store.release(id)
    store.release(id)
    XCTAssertEqual(store.ids, [])
    XCTAssertNil(store.source(for: id))
  }

  func testCausesAreNamed() {
    func code(_ error: Error) -> VideoFailure.Code {
      VideoFailure.from(error, fallback: .failed).code
    }
    XCTAssertEqual(code(AVError(.diskFull)), .noSpace)
    XCTAssertEqual(code(AVError(.operationInterrupted)), .interrupted)
    XCTAssertEqual(code(CocoaError(.fileWriteOutOfSpace)), .noSpace)
    XCTAssertEqual(code(CocoaError(.fileNoSuchFile)), .failed)
    XCTAssertEqual(code(CocoaError(.fileReadNoPermission)), .noAccess)
    XCTAssertEqual(code(AVError(.contentIsProtected)), .copyProtected)
  }

  func testVideoLeftInTheCloudIsNamed() {
    func wrapped(_ cause: NSError, times: Int) -> NSError {
      (0..<times).reduce(cause) { inner, _ in
        NSError(
          domain: NSItemProvider.errorDomain, code: -1000,
          userInfo: [NSUnderlyingErrorKey: inner])
      }
    }
    let offline = URLError(.notConnectedToInternet) as NSError
    let library = NSError(domain: "PHPhotosErrorDomain", code: 3169)
    for error in [wrapped(offline, times: 1), wrapped(library, times: 3), library] {
      XCTAssertEqual(VideoFailure.from(error, fallback: .unreadable).code, .notDownloaded)
    }
    let other = wrapped(NSError(domain: "PHPhotosErrorDomain", code: 3303), times: 1)
    XCTAssertEqual(VideoFailure.from(other, fallback: .unreadable).code, .unreadable)
  }
}
