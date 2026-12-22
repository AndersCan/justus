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
    onPercent: @escaping (Int) -> Void = { _ in }
  ) throws -> Run {
    let id = UUID().uuidString
    let store = try VideoStore.fresh(at: dir.appendingPathComponent("store-\(id)", isDirectory: true))
    let picked = dir.appendingPathComponent("picked-\(id).\(source.pathExtension)")
    try FileManager.default.copyItem(at: source, to: picked)
    let staged = try store.stage(picked, id: id)
    guard let folder = store.folder(for: id) else { throw VideoFailure(.failed, "no folder") }
    let job = VideoShrinkJob(source: staged, folder: folder, request: request, onPercent: onPercent)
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
      let clip = try await VideoClips.make(ClipSpec(turn: turn), in: dir)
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
    let clip = try await VideoClips.make(ClipSpec(seconds: 10, noisy: true), in: dir)
    let out = try await shrink(clip, VideoShrinkTests.defaultRequest)
    let limit = Double(2_500_000 + 96_000) * 10 / 8 * 1.1 + 65_536
    print("MEASURE size bytes \(out.bytes) limit \(Int(limit))")
    XCTAssertLessThanOrEqual(Double(out.bytes), limit)
  }

  func testCancelLeavesOnlyTheSourceAndRetryWorks() async throws {
    let clip = try await VideoClips.make(
      ClipSpec(width: 1920, height: 1080, seconds: 10), in: dir)
    for reason in [VideoFailure.Code.cancelled, .interrupted] {
      let stopper = Stopper()
      let run = try prepare(clip, VideoShrinkTests.defaultRequest, onPercent: { _ in
        stopper.fire(reason)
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

  func testBackgroundNoteAloneDoesNotFailAGoodJob() async throws {
    let clip = try await VideoClips.make(ClipSpec(seconds: 2), in: dir)
    let run = try prepare(clip, VideoShrinkTests.defaultRequest)
    run.job.noteBackground()
    if case .failure(let failure) = await run.job.run() {
      XCTFail("good job failed: \(failure.code.rawValue) \(failure.detail)")
    }
  }

  /// Reordered frames are stored with later times than they are shown at.
  func testRemuxKeepsPictureAndSoundTogether() async throws {
    let clip = try await VideoClips.make(ClipSpec(fps: 24, seconds: 3), in: dir)
    let source = try await shrink(clip, VideoShrinkTests.defaultRequest).file
    let kept = dir.appendingPathComponent("reordered.mp4")
    try FileManager.default.copyItem(at: source, to: kept)
    var request = VideoShrinkTests.defaultRequest
    request.mode = .remux
    let out = try await shrink(kept, request).file
    for (name, file) in [("source", kept), ("remuxed", out)] {
      let asset = AVURLAsset(url: file)
      for track in try await asset.load(.tracks) {
        let maps = try await track.load(.segments).map { $0.timeMapping }
        let text = maps.map { "\($0.source.start.seconds)>\($0.target.start.seconds)" }
        print("MEASURE \(name) \(track.mediaType.rawValue) segments \(text)")
      }
    }
    let before = try await VideoReading.frameTimes(kept)
    let after = try await VideoReading.frameTimes(out)
    XCTAssertEqual(before.count, after.count)
    for (a, b) in zip(before, after) { XCTAssertEqual(a, b, accuracy: 0.002) }
    let soundBefore = try await soundStart(kept)
    let soundAfter = try await soundStart(out)
    print("MEASURE sound starts \(soundBefore) then \(soundAfter)")
    XCTAssertEqual(soundBefore, soundAfter, accuracy: 0.003)
  }

  /// When the tone is first heard, on the timeline a player follows.
  private func soundStart(_ file: URL) async throws -> Double {
    let asset = AVURLAsset(url: file)
    let tracks = try await asset.loadTracks(withMediaType: .audio)
    let reader = try AVAssetReader(asset: asset)
    let output = AVAssetReaderAudioMixOutput(
      audioTracks: tracks,
      audioSettings: [
        AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 48_000,
        AVNumberOfChannelsKey: 1, AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false,
        AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false,
      ])
    reader.add(output)
    XCTAssertTrue(reader.startReading())
    while let sample = output.copyNextSampleBuffer() {
      guard let block = CMSampleBufferGetDataBuffer(sample) else { continue }
      let data = try block.dataBytes()
      let loud = data.withUnsafeBytes { bytes in
        bytes.bindMemory(to: Int16.self).firstIndex { abs(Int($0)) > 1000 }
      }
      if let loud {
        return CMSampleBufferGetPresentationTimeStamp(sample).seconds + Double(loud) / 48_000
      }
    }
    return -1
  }

  func testRemuxKeepsFramesRotationAndCleanBoxes() async throws {
    let clip = try await VideoClips.make(
      ClipSpec(turn: 90, location: true, takenAt: "2023-05-01T12:34:56+0200"), in: dir)
    var request = VideoShrinkTests.defaultRequest
    request.mode = .remux
    request.width = 720
    request.height = 1280
    let out = try await shrink(clip, request)
    let sourceTimes = try await VideoReading.frameTimes(clip)
    let outTimes = try await VideoReading.frameTimes(out.file)
    XCTAssertEqual(outTimes.count, sourceTimes.count)
    let facts = try await VideoProbe.facts(of: out.file)
    XCTAssertEqual(facts.rotation, 90)
    try assertClean(out.file)
    XCTAssertEqual(out.encoder, "none")
    XCTAssertLessThan(out.bytes, VideoStore.size(of: clip) + 10_000)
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
    let whole = try Data(contentsOf: clip)
    let cut = dir.appendingPathComponent("cut.mov")
    try whole.prefix(whole.count * 6 / 10).write(to: cut)
    do {
      let out = try await shrink(cut, VideoShrinkTests.defaultRequest)
      XCTAssertTrue(FileManager.default.fileExists(atPath: out.file.path))
    } catch let failure as VideoFailure {
      print("MEASURE cut clip: \(failure.code.rawValue)")
    }

    var odd = VideoShrinkTests.defaultRequest
    odd.width = 1279
    do {
      _ = try await shrink(clip, odd)
      XCTFail("odd width was accepted")
    } catch let failure as VideoFailure {
      XCTAssertEqual(failure.code, .cannotEncode)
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

  func testMemoryGrowthStaysUnderLimit() async throws {
    executionTimeAllowance = 600
    let clip = try await VideoClips.make(
      ClipSpec(width: 3840, height: 2160, fps: 30, seconds: 40, sound: false), in: dir)
    let base = VideoReading.footprint()
    let peak = PeakBox(base)
    let sampler = Task {
      var ticks = 0
      while !Task.isCancelled {
        let now = VideoReading.footprint()
        peak.record(now)
        if ticks % 50 == 0 { print("MEASURE memory at \(ticks / 10) s: \((now - base) / 1_048_576) MB") }
        ticks += 1
        try? await Task.sleep(nanoseconds: 100_000_000)
      }
    }
    let out: VideoShrinkJob.Output
    do {
      out = try await shrink(clip, VideoShrinkTests.defaultRequest)
    } catch {
      sampler.cancel()
      await sampler.value
      throw error
    }
    sampler.cancel()
    await sampler.value
    let growth = peak.highest - base
    print(
      "MEASURE memory source \(VideoStore.size(of: clip)) bytes, growth \(growth / 1_048_576) MB, elapsedMs \(out.elapsedMs)"
    )
    XCTAssertLessThanOrEqual(growth, 300 * 1_048_576)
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

/// Keeps the highest footprint seen; the sampler writes it from another task.
private final class PeakBox {
  private let lock = NSLock()
  private var top: Int64

  init(_ start: Int64) {
    top = start
  }

  func record(_ value: Int64) {
    lock.lock()
    if value > top { top = value }
    lock.unlock()
  }

  var highest: Int64 {
    lock.lock()
    defer { lock.unlock() }
    return top
  }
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
