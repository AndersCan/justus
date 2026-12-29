import AVFoundation
import ImageIO
import XCTest

final class VideoShrinkTests: XCTestCase {
  private var dir: URL!

  static var defaultRequest: VideoShrinkJob.Request {
    VideoShrinkJob.Request(
      mode: .encode, width: 1280, height: 720, videoBitrate: 2_500_000, audioBitrate: 96_000,
      maxFps: 30, keyframeSeconds: 2)
  }

  /// The High quality request: Full HD, 5 Mbit/s video.
  static var highRequest: VideoShrinkJob.Request {
    VideoShrinkJob.Request(
      mode: .encode, width: 1920, height: 1080, videoBitrate: 5_000_000, audioBitrate: 96_000,
      maxFps: 30, keyframeSeconds: 2)
  }

  override func setUp() {
    super.setUp()
    executionTimeAllowance = 180
    dir = FileManager.default.temporaryDirectory.appendingPathComponent(
      "shrink-\(UUID().uuidString)", isDirectory: true)
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
  }

  override func tearDown() {
    try? FileManager.default.removeItem(at: dir)
    super.tearDown()
  }

  // MARK: - Helpers

  private struct Run {
    let job: VideoShrinkJob
    let store: VideoStore
    let id: String
    let folder: URL
  }

  /// Copies the source (so the test keeps it), stages the copy and builds a job for it.
  private func prepare(
    _ source: URL, _ request: VideoShrinkJob.Request,
    stallLooks: Int = VideoShrinkJob.stallLooks,
    onPercent: @escaping (Int) -> Void = { _ in }
  ) throws -> Run {
    let id = UUID().uuidString
    let store = try VideoStore.fresh(at: dir.appendingPathComponent("store-\(id)", isDirectory: true))
    let picked = dir.appendingPathComponent("picked-\(id).\(source.pathExtension)")
    try FileManager.default.copyItem(at: source, to: picked)
    let staged = try store.stage(picked, id: id)
    guard let folder = store.folder(for: id) else { throw VideoFailure(.failed, "no folder") }
    let job = VideoShrinkJob(
      source: staged, folder: folder, request: request, stallLooks: stallLooks,
      onPercent: onPercent)
    return Run(job: job, store: store, id: id, folder: folder)
  }

  private func shrink(
    _ source: URL, _ request: VideoShrinkJob.Request,
    onPercent: @escaping (Int) -> Void = { _ in }
  ) async throws -> VideoShrinkJob.Output {
    let run = try prepare(source, request, onPercent: onPercent)
    switch await run.job.run() {
    case .success(let out):
      return out
    case .failure(let failure):
      print("FAILURE \(failure.code.rawValue) \(failure.detail)")
      throw failure
    }
  }

  private func posterImage(_ url: URL) throws -> CGImage {
    let data = try Data(contentsOf: url)
    guard let source = CGImageSourceCreateWithData(data as CFData, nil),
      let image = CGImageSourceCreateImageAtIndex(source, 0, nil)
    else {
      throw VideoFailure(.failed, "poster unreadable")
    }
    return image
  }

  /// The picture as RGBA bytes, row by row from the top.
  private func rgba(_ image: CGImage) throws -> [UInt8] {
    let width = image.width
    let height = image.height
    var pixels = [UInt8](repeating: 0, count: width * height * 4)
    try pixels.withUnsafeMutableBytes { raw in
      guard
        let context = CGContext(
          data: raw.baseAddress, width: width, height: height, bitsPerComponent: 8,
          bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(),
          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
      else {
        throw VideoFailure(.failed, "no context")
      }
      context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
    }
    return pixels
  }

  private func average(_ image: CGImage) throws -> Double {
    let pixels = try rgba(image)
    var sum = 0
    for i in stride(from: 0, to: pixels.count, by: 4) {
      sum += Int(pixels[i]) + Int(pixels[i + 1]) + Int(pixels[i + 2])
    }
    return Double(sum) / Double(pixels.count / 4 * 3)
  }

  private func assertClean(_ file: URL) throws {
    let data = try Data(contentsOf: file)
    XCTAssertNil(data.range(of: Data("+59.9139".utf8)), "location kept")
    let boxes = try Mp4Boxes(file)
    for path in boxes.paths {
      let parts = Set(path.split(separator: "/").map(String.init))
      XCTAssertTrue(parts.isDisjoint(with: ["udta", "meta", "uuid"]), path)
    }
    guard let moov = boxes.paths.firstIndex(of: "moov"),
      let mdat = boxes.paths.firstIndex(of: "mdat")
    else {
      XCTFail("no moov or mdat box")
      return
    }
    XCTAssertLessThan(moov, mdat, "moov must come before mdat")
  }

  private func count(_ paths: [String], _ path: String) -> Int {
    paths.filter { $0 == path }.count
  }

  // MARK: - Tests

  func testFourTurnsComeOutUpright() async throws {
    for turn in [0, 90, 180, 270] {
      let clip = try await VideoClips.make(ClipSpec(seconds: 1, turn: turn), in: dir)
      var request = VideoShrinkTests.defaultRequest
      if turn == 90 || turn == 270 {
        request.width = 720
        request.height = 1280
      }
      let out = try await shrink(clip, request)
      let facts = try await VideoProbe.facts(of: out.file)
      XCTAssertEqual(facts.width, request.width, "turn \(turn)")
      XCTAssertEqual(facts.height, request.height, "turn \(turn)")
      XCTAssertEqual(facts.rotation, 0, "turn \(turn)")
      let picture = try await VideoReading.image(out.file, at: 0.5)
      XCTAssertEqual(
        VideoReading.corners(picture), VideoClips.displayedCorners(turn: turn), "turn \(turn)")
      let poster = try posterImage(out.poster)
      XCTAssertEqual(
        VideoReading.corners(poster), VideoClips.displayedCorners(turn: turn),
        "poster turn \(turn)")
      XCTAssertLessThanOrEqual(max(poster.width, poster.height), 640)
    }
  }

  func testSilentSourceHasNoAudioTrack() async throws {
    let clip = try await VideoClips.make(ClipSpec(sound: false), in: dir)
    let out = try await shrink(clip, VideoShrinkTests.defaultRequest)
    let facts = try await VideoProbe.facts(of: out.file)
    XCTAssertNil(facts.audioCodec)
    XCTAssertEqual(count(try Mp4Boxes(out.file).paths, "moov/trak"), 1)
  }

  func testSoundIsKeptAsAacStereo() async throws {
    let clip = try await VideoClips.make(ClipSpec(), in: dir)
    let out = try await shrink(clip, VideoShrinkTests.defaultRequest)
    let facts = try await VideoProbe.facts(of: out.file)
    let boxes = try Mp4Boxes(out.file)
    XCTAssertEqual(count(boxes.paths, "moov/trak"), 2)
    XCTAssertEqual(count(boxes.paths, "moov/trak/mdia/minf/smhd"), 1, "one audio track")
    XCTAssertEqual(facts.audioCodec, "aac")
    XCTAssertEqual(facts.audioChannels, 2)
    let peak = try await VideoReading.soundPeak(out.file)
    XCTAssertGreaterThan(peak, 0.05)
    let source = try await VideoProbe.facts(of: clip)
    let lengthDiff = abs(Double(facts.durationMs - source.durationMs)) / 1000
    XCTAssertLessThanOrEqual(lengthDiff, 0.15)
  }

  func testSixtyFpsIsCappedAndTwentyFourFpsIsKept() async throws {
    let fast = try await VideoClips.make(ClipSpec(fps: 60, seconds: 2), in: dir)
    let fastOut = try await shrink(fast, VideoShrinkTests.defaultRequest)
    let fastTimes = try await VideoReading.frameTimes(fastOut.file)
    let fastSource = try await VideoReading.frameTimes(fast)
    XCTAssertLessThanOrEqual(fastTimes.count, Int(30 * 2 * 1.02 + 1))
    XCTAssertGreaterThanOrEqual(fastTimes.count, 55)
    for t in fastTimes {
      XCTAssertTrue(fastSource.contains { abs($0 - t) <= 0.002 }, "time \(t) not a source time")
    }

    let slow = try await VideoClips.make(ClipSpec(fps: 24, seconds: 2), in: dir)
    let slowOut = try await shrink(slow, VideoShrinkTests.defaultRequest)
    let slowTimes = try await VideoReading.frameTimes(slowOut.file)
    let slowSource = try await VideoReading.frameTimes(slow)
    XCTAssertEqual(slowTimes.count, slowSource.count)
    for (a, b) in zip(slowTimes, slowSource) {
      XCTAssertLessThanOrEqual(abs(a - b), 0.002)
    }
  }

  func testHlgSourceComesOutSdrH264() async throws {
    let clip: URL
    do {
      clip = try await VideoClips.make(ClipSpec(hlg: true), in: dir)
    } catch let skip as ClipSkip {
      print("MEASURE hlg writer: \(skip.reason)")
      throw XCTSkip(skip.reason)
    }
    let out: VideoShrinkJob.Output
    do {
      out = try await shrink(clip, VideoShrinkTests.defaultRequest)
    } catch let failure as VideoFailure {
      print("MEASURE hlg shrink: \(failure.code.rawValue) \(failure.detail)")
      XCTFail("hlg shrink failed")
      return
    }
    let facts = try await VideoProbe.facts(of: out.file)
    XCTAssertFalse(facts.hdr)
    XCTAssertEqual(facts.codec, "h264")
    let picture = try await VideoReading.image(out.file, at: 0.5)
    let pixels = try rgba(picture)
    let index = ((picture.height / 8) * picture.width + picture.width / 2) * 4
    let grey = Int(pixels[index])
    print("MEASURE hlg grey pixel: \(grey)")
    XCTAssertTrue((60...220).contains(grey))
  }

  func testTrimRemovesTheEdges() async throws {
    let clip = try await VideoClips.make(ClipSpec(seconds: 4), in: dir)
    let edited = try await VideoClips.edited(clip, in: dir) { comp in
      // Last half second first, so the first removal does not shift its range.
      comp.removeTimeRange(
        CMTimeRange(
          start: CMTime(seconds: 3.5, preferredTimescale: 600),
          duration: CMTime(seconds: 0.5, preferredTimescale: 600)))
      comp.removeTimeRange(
        CMTimeRange(
          start: .zero, duration: CMTime(seconds: 1, preferredTimescale: 600)))
    }
    let out = try await shrink(edited, VideoShrinkTests.defaultRequest)
    let facts = try await VideoProbe.facts(of: out.file)
    XCTAssertEqual(Double(facts.durationMs) / 1000, 2.5, accuracy: 0.1)
  }

  func testSlowMotionStretchesTheSection() async throws {
    let clip = try await VideoClips.make(ClipSpec(fps: 60, seconds: 3), in: dir)
    let edited = try await VideoClips.edited(clip, in: dir) { comp in
      comp.scale(
        CMTimeRange(
          start: CMTime(seconds: 1, preferredTimescale: 600),
          duration: CMTime(seconds: 1, preferredTimescale: 600)),
        toDuration: CMTime(seconds: 4, preferredTimescale: 600))
    }
    let out = try await shrink(edited, VideoShrinkTests.defaultRequest)
    let facts = try await VideoProbe.facts(of: out.file)
    XCTAssertEqual(Double(facts.durationMs) / 1000, 6, accuracy: 0.15)
    let times = try await VideoReading.frameTimes(out.file)
    XCTAssertLessThanOrEqual(times.count, Int(30 * 6 * 1.02 + 1))
    XCTAssertNotNil(facts.audioCodec)
    let peak = try await VideoReading.soundPeak(out.file)
    XCTAssertGreaterThan(peak, 0.05)
  }

  func testOutputHasNoLocationOrCameraBoxesAndKeepsTheShape() async throws {
    let clip = try await VideoClips.make(
      ClipSpec(seconds: 6, location: true, takenAt: "2023-05-01T12:34:56+0200"), in: dir)
    let log = PercentLog()
    let out = try await shrink(clip, VideoShrinkTests.defaultRequest, onPercent: { log.add($0) })
    try assertClean(out.file)
    let boxes = try Mp4Boxes(out.file)
    XCTAssertEqual(boxes.profile, 100)
    XCTAssertNotNil(boxes.level)
    XCTAssertLessThanOrEqual(Int(boxes.level ?? 0), 41)
    XCTAssertEqual(count(boxes.paths, "moov/trak"), 2)
    XCTAssertEqual(count(boxes.paths, "moov/trak/mdia/minf/vmhd"), 1)
    XCTAssertEqual(count(boxes.paths, "moov/trak/mdia/minf/smhd"), 1)
    let facts = try await VideoProbe.facts(of: out.file)
    XCTAssertNotNil(facts.keyframeGapMs)
    XCTAssertLessThanOrEqual(facts.keyframeGapMs ?? Int.max, 2100)
    let values = log.values
    XCTAssertFalse(values.isEmpty)
    XCTAssertTrue(values.allSatisfy { (0...100).contains($0) }, "\(values)")
    XCTAssertEqual(values, values.sorted(), "percents must not fall: \(values)")
  }

  func testSizeStaysNearTheBitrateTarget() async throws {
    for request in [VideoShrinkTests.defaultRequest, VideoShrinkTests.highRequest] {
      let clip = try await VideoClips.make(
        ClipSpec(width: request.width, height: request.height, seconds: 5, noisy: true), in: dir)
      let out = try await shrink(clip, request)
      let limit =
        Double(request.videoBitrate + request.audioBitrate) * 5 / 8 * 1.1 + 65_536
      print("MEASURE size width \(request.width) bytes \(out.bytes) limit \(Int(limit))")
      XCTAssertLessThanOrEqual(Double(out.bytes), limit, "width \(request.width)")
      let facts = try await VideoProbe.facts(of: out.file)
      XCTAssertEqual(facts.width, request.width, "width \(request.width)")
      XCTAssertEqual(facts.height, request.height, "height \(request.height)")
    }
  }

  func testCancelLeavesOnlyTheSourceAndRetryWorks() async throws {
    let clip = try await VideoClips.make(
      ClipSpec(width: 1920, height: 1080, seconds: 3), in: dir)
    for (reason, moment) in [(VideoFailure.Code.cancelled, 0), (.interrupted, 60)] {
      let stopper = Stopper()
      let run = try prepare(clip, VideoShrinkTests.defaultRequest, onPercent: {
        if $0 >= moment { stopper.fire(reason) }
      })
      stopper.job = run.job
      guard case .failure(let failure) = await run.job.run() else {
        XCTFail("\(reason) job still succeeded")
        return
      }
      XCTAssertEqual(failure.code, reason)
      let names = try FileManager.default.contentsOfDirectory(atPath: run.folder.path)
      XCTAssertEqual(names.count, 1, "\(names)")
      XCTAssertTrue(names.allSatisfy { $0.hasPrefix("source.") }, "\(names)")
      let again = try await shrink(clip, VideoShrinkTests.defaultRequest)
      XCTAssertGreaterThan(again.bytes, 0)
    }
  }

  /// A cancel can come while either track is being read.
  func testCancelAtManyMoments() async throws {
    let clip = try await VideoClips.make(ClipSpec(seconds: 4), in: dir)
    for turn in 0..<40 {
      let stopper = Stopper()
      let run = try prepare(clip, VideoShrinkTests.defaultRequest) { _ in
        DispatchQueue.global().asyncAfter(deadline: .now() + .milliseconds(turn * 4)) {
          stopper.fire(.cancelled)
        }
      }
      stopper.job = run.job
      guard case .failure(let failure) = await run.job.run() else {
        XCTFail("cancel \(turn) came too late")
        return
      }
      XCTAssertEqual(failure.code, .cancelled)
    }
  }

  func testStopBeforeRunIsCancelled() async throws {
    let clip = try await VideoClips.make(ClipSpec(seconds: 2), in: dir)
    let run = try prepare(clip, VideoShrinkTests.defaultRequest)
    run.job.stop(.cancelled)
    guard case .failure(let failure) = await run.job.run() else {
      XCTFail("stopped job succeeded")
      return
    }
    XCTAssertEqual(failure.code, .cancelled)
  }

  /// The pictures hang far longer than a job may stand still, as a call that never returns would.
  private func hangingRun(
    stallLooks: Int = 4, onHang: @escaping () -> Void = {}
  ) async throws -> Run {
    let clip = try await VideoClips.make(ClipSpec(seconds: 2), in: dir)
    return try prepare(clip, VideoShrinkTests.defaultRequest, stallLooks: stallLooks) { _ in
      onHang()
      Thread.sleep(forTimeInterval: 40)
    }
  }

  private func requireFailure(of run: Run, withinSeconds limit: Double) async throws -> VideoFailure {
    let started = Date()
    let result = await run.job.run()
    XCTAssertLessThan(Date().timeIntervalSince(started), limit)
    guard case .failure(let failure) = result else { throw VideoFailure(.failed, "went on") }
    return failure
  }

  func testAJobThatHangsEndsAsStalled() async throws {
    let run = try await hangingRun()
    let failure = try await requireFailure(of: run, withinSeconds: 30)
    XCTAssertEqual(failure.code, .failed)
    XCTAssertEqual(failure.detail, "stalled")
  }

  func testAJobThatHangsAfterTheAppWasLeftIsInterrupted() async throws {
    let run = try await hangingRun()
    run.job.noteBackground()
    let failure = try await requireFailure(of: run, withinSeconds: 30)
    XCTAssertEqual(failure.code, .interrupted)
  }

  func testAJobThatHangsCanStillBeCancelled() async throws {
    let stopper = Stopper()
    let run = try await hangingRun(stallLooks: VideoShrinkJob.stallLooks) {
      stopper.fire(.cancelled)
    }
    stopper.job = run.job
    let failure = try await requireFailure(of: run, withinSeconds: 30)
    XCTAssertEqual(failure.code, .cancelled)
  }

  func testBackgroundNoteAloneDoesNotFailAGoodJob() async throws {
    let clip = try await VideoClips.make(ClipSpec(seconds: 2), in: dir)
    let run = try prepare(clip, VideoShrinkTests.defaultRequest)
    run.job.noteBackground()
    if case .failure(let failure) = await run.job.run() {
      XCTFail("good job failed: \(failure.code.rawValue) \(failure.detail)")
    }
  }

  /// The encoder stores reordered frames and a lead-in of sound, and an edit
  /// list that hides both. A copy of such a file must still start as it does.
  func testPictureAndSoundStayTogether() async throws {
    let clip = try await VideoClips.make(
      ClipSpec(fps: 24, seconds: 2, blackSeconds: 1, quietSeconds: 1), in: dir)
    let shrunk = dir.appendingPathComponent("shrunk.mp4")
    try FileManager.default.copyItem(
      at: try await shrink(clip, VideoShrinkTests.defaultRequest).file, to: shrunk)
    var request = VideoShrinkTests.defaultRequest
    request.mode = .remux
    let copied = try await shrink(shrunk, request).file
    let times = try await VideoReading.frameTimes(clip)
    for (name, file) in [("source", clip), ("shrunk", shrunk), ("copied", copied)] {
      let picture = try await VideoReading.pictureStart(file)
      let sound = try await VideoReading.soundStart(file)
      var starts: [String] = []
      for track in try await AVURLAsset(url: file).load(.tracks) {
        let maps = try await track.load(.segments).map { $0.timeMapping }
        starts += maps.map { "\($0.source.start.seconds)>\($0.target.start.seconds)" }
      }
      print("MEASURE sync \(name): picture \(picture) sound \(sound) stored>shown \(starts)")
      XCTAssertEqual(picture, 1, accuracy: 0.002, name)
      XCTAssertEqual(sound, 1, accuracy: 0.02, name)
      let shown = try await VideoReading.frameTimes(file)
      XCTAssertEqual(shown.count, times.count, name)
      for (a, b) in zip(shown, times) { XCTAssertEqual(a, b, accuracy: 0.002, name) }
    }
  }

  func testRemuxDropsTextStoredWithThePicture() async throws {
    let clip = try await VideoClips.make(ClipSpec(sound: false), in: dir)
    let tagged = dir.appendingPathComponent("tagged.mp4")
    try await VideoClips.withText("+59.9139+010.7522/", in: clip, to: tagged)
    XCTAssertNotNil(try Data(contentsOf: tagged).range(of: Data("+59.9139".utf8)))
    var request = VideoShrinkTests.defaultRequest
    request.mode = .remux
    let out = try await shrink(tagged, request)
    try assertClean(out.file)
    let before = try await VideoProbe.facts(of: tagged)
    let after = try await VideoProbe.facts(of: out.file)
    XCTAssertEqual(after.keyframeGapMs, before.keyframeGapMs)
    XCTAssertFalse(after.hasTrimEdit)
    let times = try await VideoReading.frameTimes(out.file)
    XCTAssertEqual(times.count, 60)
    let picture = try await VideoReading.image(out.file, at: 1)
    XCTAssertEqual(VideoReading.corners(picture), VideoClips.displayedCorners(turn: 0))
  }

  func testRemuxRefusesHiddenFootage() async throws {
    let clip = try await VideoClips.make(ClipSpec(sound: false), in: dir)
    let edited = try await VideoClips.edited(clip, in: dir) {
      $0.removeTimeRange(CMTimeRange(start: .zero, end: CMTime(value: 2, timescale: 30)))
    }
    var request = VideoShrinkTests.defaultRequest
    request.mode = .remux
    do {
      _ = try await shrink(edited, request)
      XCTFail("hidden frames were copied")
    } catch let failure as VideoFailure {
      XCTAssertEqual(failure.code, .unsupportedSource)
    }
  }

  func testCutFilesAreUnreadable() async throws {
    let clip = try await VideoClips.make(ClipSpec(seconds: 4, indexFirst: true), in: dir)
    let whole = try Data(contentsOf: clip)
    let head = try XCTUnwrap(whole.range(of: Data("moov".utf8)))
    XCTAssertLessThan(head.lowerBound, try XCTUnwrap(whole.range(of: Data("mdat".utf8))).lowerBound)
    XCTAssertFalse(try VideoStore.isCutOff(clip))
    for share in [0.5, 0.95, 0.995] {
      let cut = dir.appendingPathComponent("cut-\(share).mov")
      try whole.prefix(Int(Double(whole.count) * share)).write(to: cut)
      do {
        let facts = try await VideoProbe.facts(of: cut)
        XCTFail("cut at \(share) was read as \(facts.durationMs) ms")
      } catch let failure as VideoFailure {
        XCTAssertEqual(failure.code, .unreadable, failure.detail)
      }
      for mode in [VideoShrinkJob.Request.Mode.encode, .remux] {
        var request = VideoShrinkTests.defaultRequest
        request.mode = mode
        do {
          let out = try await shrink(cut, request)
          let seconds = try await AVURLAsset(url: out.file).load(.duration).seconds
          XCTFail("cut at \(share) came out as \(seconds) s")
        } catch let failure as VideoFailure {
          XCTAssertEqual(failure.code, .unreadable, failure.detail)
        }
      }
    }
  }

  func testLastFrameThatStaysLongIsNoLostEnd() async throws {
    let short = try await VideoClips.make(ClipSpec(seconds: 2, sound: false), in: dir)
    let clip = dir.appendingPathComponent("still-end.mp4")
    try await VideoClips.withLastFrame(staying: 3, in: short, to: clip)
    let source = try await VideoProbe.facts(of: clip)
    XCTAssertGreaterThan(source.durationMs, 4_500)
    for mode in [VideoShrinkJob.Request.Mode.encode, .remux] {
      var request = VideoShrinkTests.defaultRequest
      request.mode = mode
      let out = try await shrink(clip, request)
      let seconds = try await AVURLAsset(url: out.file).load(.duration).seconds
      XCTAssertGreaterThan(seconds, 1.9)
    }
  }

  func testSoundThatEndsBeforeThePictureIsKept() async throws {
    let clip = try await VideoClips.make(ClipSpec(seconds: 4, soundSeconds: 2), in: dir)
    let out = try await shrink(clip, VideoShrinkTests.defaultRequest)
    let seconds = try await AVURLAsset(url: out.file).load(.duration).seconds
    XCTAssertEqual(seconds, 4, accuracy: 0.1)
  }

  func testBrokenInputsFailCleanly() async throws {
    let noise = dir.appendingPathComponent("noise.mov")
    try Data((0..<50_000).map { _ in UInt8.random(in: 0...255) }).write(to: noise)
    do {
      _ = try await shrink(noise, VideoShrinkTests.defaultRequest)
      XCTFail("random bytes were accepted")
    } catch let failure as VideoFailure {
      XCTAssertEqual(failure.code, .unreadable)
    }

    let clip = try await VideoClips.make(ClipSpec(seconds: 2), in: dir)

    let refused: [(inout VideoShrinkJob.Request) -> Void] = [
      { $0.width = 1279 }, { $0.height = 0 }, { $0.videoBitrate = 0 }, { $0.maxFps = 0 },
      { $0.keyframeSeconds = 0 },
    ]
    for (index, change) in refused.enumerated() {
      var request = VideoShrinkTests.defaultRequest
      change(&request)
      do {
        _ = try await shrink(clip, request)
        XCTFail("bad request \(index) was accepted")
      } catch let failure as VideoFailure {
        XCTAssertEqual(failure.code, .cannotEncode, "bad request \(index)")
      }
    }
  }

  func testBlackStartDoesNotMakeABlackPoster() async throws {
    let clip = try await VideoClips.make(ClipSpec(blackSeconds: 0.5), in: dir)
    let out = try await shrink(clip, VideoShrinkTests.defaultRequest)
    let poster = try posterImage(out.poster)
    XCTAssertEqual(VideoReading.corners(poster), VideoClips.displayedCorners(turn: 0))
    let brightness = try average(poster)
    XCTAssertGreaterThan(brightness, 30)
  }

  /// The simulator encodes in this process, so the total says little about a
  /// phone. Memory that is not given back grows with the length of the video:
  /// half of this one is 120 frames of 12 MB.
  func testMemoryDoesNotGrowWithLength() async throws {
    let clip = try await VideoClips.make(
      ClipSpec(width: 3840, height: 2160, seconds: 8, sound: false), in: dir)
    let base = VideoReading.footprint()
    let log = MemoryLog()
    let out = try await shrink(
      clip, VideoShrinkTests.defaultRequest,
      onPercent: { log.add(percent: $0, bytes: VideoReading.footprint() - base) })
    let samples = log.values.map { "\($0.percent)%:\($0.bytes / 1_048_576)" }
    print("MEASURE memory MB \(samples.joined(separator: " ")), elapsedMs \(out.elapsedMs)")
    let first = try XCTUnwrap(log.values.filter { $0.percent < 50 }.map(\.bytes).max())
    let second = try XCTUnwrap(log.values.filter { $0.percent >= 50 }.map(\.bytes).max())
    XCTAssertLessThanOrEqual(second - first, 60 * 1_048_576)
  }

  func testFixtureForSimulator() async throws {
    let clip = try await VideoClips.make(
      ClipSpec(width: 640, height: 360, fps: 24, seconds: 3), in: dir)
    var request = VideoShrinkTests.defaultRequest
    request.width = 640
    request.height = 360
    request.videoBitrate = 500_000
    let out = try await shrink(clip, request)
    XCTAssertLessThan(out.bytes, 300_000)
    let attachment = XCTAttachment(contentsOfFile: out.file)
    attachment.name = "ios-simulator.mp4"
    attachment.lifetime = .keepAlways
    add(attachment)
  }
}

/// Collects progress values; the job may call back from its own queue.
private final class PercentLog {
  private let lock = NSLock()
  private var items: [Int] = []

  func add(_ value: Int) {
    lock.lock()
    items.append(value)
    lock.unlock()
  }

  var values: [Int] {
    lock.lock()
    defer { lock.unlock() }
    return items
  }
}

/// Collects the memory in use at each progress step.
private final class MemoryLog {
  private let lock = NSLock()
  private var items: [(percent: Int, bytes: Int64)] = []

  func add(percent: Int, bytes: Int64) { lock.withLock { items.append((percent, bytes)) } }

  var values: [(percent: Int, bytes: Int64)] { lock.withLock { items } }
}

/// Fires one cancel reason at most once, from the job's progress callback.
private final class Stopper {
  private let lock = NSLock()
  private var fired = false
  /// Set once, before the job runs.
  var job: VideoShrinkJob?

  func fire(_ reason: VideoFailure.Code) {
    lock.lock()
    let first = !fired
    fired = true
    let target = job
    lock.unlock()
    if first { target?.stop(reason) }
  }
}
