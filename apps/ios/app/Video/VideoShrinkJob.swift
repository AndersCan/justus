import AVFoundation

/// Shrinks one video, or rebuilds its file without touching the samples.
///
/// The reader and the writer meet in one loop for each track, each on its own
/// queue. A loop waits only on its own input and looks at the writer's status
/// while it waits, so a writer that fails, a stop, or the other track's end
/// always lets it out.
final class VideoShrinkJob {
  struct Request {
    enum Mode: String { case encode, remux }
    var mode: Mode
    var width: Int
    var height: Int
    var videoBitrate: Int
    var audioBitrate: Int
    var maxFps: Double
    var keyframeSeconds: Double
  }

  struct Output {
    let file: URL
    let poster: URL
    let bytes: Int64
    let encoder: String
    let elapsedMs: Int
  }

  private struct Track {
    let output: AVAssetReaderOutput
    let input: AVAssetWriterInput
    /// The last change to a sample before it is written.
    var finish: (CMSampleBuffer) throws -> CMSampleBuffer = { $0 }
  }

  private struct Plan {
    var video: Track
    var audio: Track?
    /// False for a frame to leave out; throws when the frame cannot be used at all.
    var keepsFrame: (CMSampleBuffer) throws -> Bool = { _ in true }
  }

  private let source: URL
  private let folder: URL
  // Named for each job: one that was left behind may still wake up while its video is shrunk again.
  private let file: URL
  private let poster: URL
  /// A stopped writer leaves its own temporary file behind, so it gets a folder to empty.
  private let scratch: URL
  private let request: Request
  private let onPercent: (Int) -> Void
  private let stallLooks: Int

  /// Guards the values below: `stop` comes from another thread.
  private let lock = NSLock()
  private var stopped: VideoFailure.Code?
  private var wentToBackground = false
  private var reader: AVAssetReader?
  /// The writer once it only has to finish: before that, it must not be cancelled from outside.
  private var finishing: AVAssetWriter?
  private var waiting: CheckedContinuation<Result<Output, VideoFailure>, Never>?
  private var problem: VideoFailure?
  private var samplesWritten: Int64 = 0

  private static let lookEveryNanoseconds: UInt64 = 250_000_000
  /// Two minutes of looks.
  static let stallLooks = 480
  /// Five seconds of looks, for a job that was told to end.
  private static let endingLooks = 20

  /// `folder` holds the output and the poster, and temporary files while the job runs.
  init(
    source: URL, folder: URL, request: Request, stallLooks: Int = VideoShrinkJob.stallLooks,
    onPercent: @escaping (Int) -> Void
  ) {
    self.source = source
    self.folder = folder
    let name = UUID().uuidString
    file = folder.appendingPathComponent("\(name).mp4")
    poster = folder.appendingPathComponent("\(name).jpg")
    scratch = folder.appendingPathComponent(name, isDirectory: true)
    self.request = request
    self.stallLooks = stallLooks
    self.onPercent = onPercent
  }

  /// Ends the job with `reason`. The first reason wins; safe to call at any time.
  func stop(_ reason: VideoFailure.Code) {
    let reader = lock.withLock {
      stopped = stopped ?? reason
      return self.reader
    }
    reader?.cancelReading()
  }

  /// The system takes the encoder and the GPU from an app in the background,
  /// under many error codes. A failure after this counts as an interruption.
  func noteBackground() {
    lock.withLock { wentToBackground = true }
  }

  /// Always answers: work that stands still is told to end, and left behind when it does not.
  /// AVFoundation can hang in any call, and most of them cannot be taken back.
  func run() async -> Result<Output, VideoFailure> {
    let watch = Task {
      guard await standsStill() else { return }
      giveUp()
      guard await standsStill() else { return }
      answer(.failure(settle(Self.stalled)))
    }
    defer { watch.cancel() }
    return await withCheckedContinuation { waiting in
      lock.withLock { self.waiting = waiting }
      Task { answer(await work()) }
    }
  }

  /// The first answer counts.
  private func answer(_ result: Result<Output, VideoFailure>) {
    let waiting = lock.withLock {
      defer { self.waiting = nil }
      return self.waiting
    }
    waiting?.resume(returning: result)
  }

  private func work() async -> Result<Output, VideoFailure> {
    let started = Date()
    defer { try? FileManager.default.removeItem(at: scratch) }
    do {
      try FileManager.default.createDirectory(at: scratch, withIntermediateDirectories: true)
      try await write()
      try checkStopped()
      try await VideoPoster.write(from: file, to: poster)
      try checkStopped()
      let elapsed = Int(Date().timeIntervalSince(started) * 1000)
      let encoder = request.mode == .remux ? "none" : "avfoundation-h264"
      return .success(
        Output(
          file: file, poster: poster, bytes: VideoStore.size(of: file), encoder: encoder,
          elapsedMs: elapsed))
    } catch {
      try? FileManager.default.removeItem(at: file)
      try? FileManager.default.removeItem(at: poster)
      return .failure(settle(VideoFailure.from(error, fallback: .failed)))
    }
  }

  /// Being stopped, or losing the encoder in the background, explains any error that follows.
  private func settle(_ failure: VideoFailure) -> VideoFailure {
    lock.lock()
    defer { lock.unlock() }
    if let stopped { return VideoFailure(stopped, failure.detail) }
    if wentToBackground, failure.code != .noSpace {
      return VideoFailure(.interrupted, failure.detail)
    }
    return failure
  }

  private func checkStopped() throws {
    lock.lock()
    defer { lock.unlock() }
    if let stopped { throw VideoFailure(stopped) }
    if let problem { throw problem }
  }

  // MARK: - Standing still

  private static let stalled = VideoFailure(.failed, "stalled")

  /// Answers true once nothing was written for too long, and false when it is cancelled.
  private func standsStill() async -> Bool {
    var stall = StallCount(limit: stallLooks)
    var ending = StallCount(limit: Self.endingLooks)
    while true {
      try? await Task.sleep(nanoseconds: Self.lookEveryNanoseconds)
      guard !Task.isCancelled else { return false }
      let (samples, isEnding) = lock.withLock {
        (samplesWritten, stopped != nil || problem != nil)
      }
      // The samples stop once all are handed over; then only the files still grow.
      let done = samples + Self.bytes(in: folder) + Self.bytes(in: scratch)
      let isStill = isEnding ? ending.isStalled(at: done) : stall.isStalled(at: done)
      if isStill { return true }
    }
  }

  private func giveUp() {
    let (reader, finishing) = lock.withLock {
      problem = problem ?? Self.stalled
      return (self.reader, self.finishing)
    }
    // Either call may wait for the work that hangs.
    DispatchQueue.global().async {
      reader?.cancelReading()
      finishing?.cancelWriting()
    }
  }

  private static func bytes(in folder: URL) -> Int64 {
    let files = try? FileManager.default.contentsOfDirectory(
      at: folder, includingPropertiesForKeys: nil)
    return (files ?? []).reduce(0) { $0 + VideoStore.size(of: $1) }
  }

  // MARK: - Setting up

  private func write() async throws {
    guard try !VideoStore.isCutOff(source) else { throw VideoFailure(.unreadable, "cut off") }
    let asset = AVURLAsset(
      url: source, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
    let reader: AVAssetReader
    let duration: CMTime
    let video: AVAssetTrack
    let sound: AVAssetTrack?
    do {
      duration = try await asset.load(.duration)
      guard let first = try await asset.loadTracks(withMediaType: .video).first else {
        throw VideoFailure(.unsupportedSource, "no picture")
      }
      video = first
      sound = try await VideoProbe.soundTrack(of: asset)
      reader = try AVAssetReader(asset: asset)
    } catch {
      throw VideoFailure.from(error, fallback: .unreadable)
    }
    guard duration.isNumeric, duration > .zero else { throw VideoFailure(.unreadable, "no length") }
    try VideoStore.requireSpace(expectedBytes(seconds: duration.seconds), at: folder)

    let writer = try AVAssetWriter(url: file, fileType: .mp4)
    writer.shouldOptimizeForNetworkUse = true
    writer.directoryForTemporaryFiles = scratch
    let plan = request.mode == .remux
      ? try await remuxPlan(video: video, sound: sound)
      : try await encodePlan(video: video, sound: sound, duration: duration, writer: writer)
    for track in [plan.video, plan.audio].compactMap({ $0 }) {
      // Handed on at once and never changed, so no copy is needed.
      track.output.alwaysCopiesSampleData = false
      track.input.expectsMediaDataInRealTime = false
      guard reader.canAdd(track.output) else { throw VideoFailure(.unsupportedSource, "reader") }
      guard writer.canAdd(track.input) else { throw VideoFailure(.cannotEncode, "writer") }
      reader.add(track.output)
      writer.add(track.input)
    }
    try await copy(plan, from: reader, to: writer, seconds: duration.seconds)
    try await Self.requireLength(
      duration.seconds - VideoProbe.lastFrameSeconds(of: video), of: file)
  }

  /// The reader can end early without an error. The same rule as `isShorter`
  /// in `@justus/core`: a dropped last frame is no loss.
  private static func requireLength(_ promised: Double, of file: URL) async throws {
    let written = try await AVURLAsset(url: file).load(.duration).seconds
    guard promised - written <= max(0.5, promised * 0.02) else {
      throw VideoFailure(.unreadable, "\(written) of \(promised) s")
    }
  }

  /// Twice the finished file: the writer rewrites it to put the index first.
  private func expectedBytes(seconds: Double) -> Int64 {
    if request.mode == .remux { return VideoStore.size(of: source) * 2 }
    let bits = Double(request.videoBitrate + request.audioBitrate) * seconds
    return Int64(bits / 8 * 1.1 * 2) + 131_072
  }

  /// Copied samples carry the times of the stored media, which can start later
  /// than the timeline does, so each track is moved to where a player shows it.
  private func remuxPlan(video: AVAssetTrack, sound: AVAssetTrack?) async throws -> Plan {
    if try await VideoProbe.hidesMedia(video: video, sound: sound) {
      throw VideoFailure(.unsupportedSource, "hidden parts cannot be copied")
    }
    func untouched(_ track: AVAssetTrack, _ type: AVMediaType) async throws -> Track {
      let format = try await track.load(.formatDescriptions).first
      return Track(
        output: AVAssetReaderTrackOutput(track: track, outputSettings: nil),
        input: AVAssetWriterInput(mediaType: type, outputSettings: nil, sourceFormatHint: format))
    }
    var plan = Plan(video: try await untouched(video, .video))
    plan.video.input.transform = try await video.load(.preferredTransform)
    let map = try await video.load(.segments).first { !$0.isEmpty }?.timeMapping
    let shift = map.map { $0.source.start - $0.target.start } ?? .zero
    plan.video.finish = {
      try SampleCopy.moved(SampleCopy.pictureOnly($0), earlierBy: shift)
    }
    guard let sound else { return plan }
    var track = try await untouched(sound, .audio)
    let shownFrom = try await sound.load(.segments).first { !$0.isEmpty }?
      .timeMapping.target.start ?? .zero
    var soundShift: CMTime?
    track.finish = { sample in
      let shift = soundShift ?? SampleCopy.soundShift(first: sample, shownFrom: shownFrom)
      soundShift = shift
      return try SampleCopy.moved(sample, earlierBy: shift)
    }
    plan.audio = track
    return plan
  }

  private func encodePlan(
    video: AVAssetTrack, sound: AVAssetTrack?, duration: CMTime, writer: AVAssetWriter
  ) async throws -> Plan {
    guard try await video.load(.isDecodable) else {
      throw VideoFailure(.unsupportedSource, "picture cannot be decoded")
    }
    let rate = Double(try await video.load(.nominalFrameRate))
    let settings = videoSettings(fps: rate > 0 ? min(rate, request.maxFps) : request.maxFps)
    guard request.maxFps > 0, request.videoBitrate > 0, request.keyframeSeconds > 0,
      request.width > 0, request.height > 0, request.width % 2 == 0, request.height % 2 == 0,
      writer.canApply(outputSettings: settings, forMediaType: .video)
    else { throw VideoFailure(.cannotEncode, "picture settings") }
    let frames = AVAssetReaderVideoCompositionOutput(
      videoTracks: [video],
      videoSettings: [
        kCVPixelBufferPixelFormatTypeKey as String:
          kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
      ])
    frames.videoComposition = try await composition(for: video, duration: duration)
    var plan = Plan(
      video: Track(
        output: frames, input: AVAssetWriterInput(mediaType: .video, outputSettings: settings)))
    var cap = FrameCap(maxFps: request.maxFps)
    let hdr = try await video.load(.mediaCharacteristics).contains(.containsHDRVideo)
    plan.keepsFrame = { sample in
      if hdr, !Self.isStandardRange(sample) {
        throw VideoFailure(.cannotConvertHdr, "frame is not BT.709")
      }
      return cap.keeps(CMSampleBufferGetPresentationTimeStamp(sample).seconds)
    }
    guard let sound else { return plan }

    guard try await sound.load(.isDecodable) else {
      throw VideoFailure(.soundWouldBeLost, "sound cannot be decoded")
    }
    let sampleRate = try await outputSampleRate(of: sound)
    let aac: [String: Any] = [
      AVFormatIDKey: kAudioFormatMPEG4AAC,
      AVSampleRateKey: sampleRate,
      AVNumberOfChannelsKey: 2,
      AVEncoderBitRateKey: request.audioBitrate,
    ]
    guard request.audioBitrate > 0, writer.canApply(outputSettings: aac, forMediaType: .audio)
    else { throw VideoFailure(.soundWouldBeLost, "sound settings") }
    // The mix follows the timeline, slowed parts included, and folds any
    // number of channels into two.
    plan.audio = Track(
      output: AVAssetReaderAudioMixOutput(
        audioTracks: [sound],
        audioSettings: [
          AVFormatIDKey: kAudioFormatLinearPCM,
          AVSampleRateKey: sampleRate,
          AVNumberOfChannelsKey: 2,
          AVLinearPCMBitDepthKey: 16,
          AVLinearPCMIsFloatKey: false,
          AVLinearPCMIsBigEndianKey: false,
          AVLinearPCMIsNonInterleaved: false,
        ]),
      input: AVAssetWriterInput(mediaType: .audio, outputSettings: aac))
    return plan
  }

  private func outputSampleRate(of sound: AVAssetTrack) async throws -> Double {
    let format = try await sound.load(.formatDescriptions).first
    let rate = format.flatMap { CMAudioFormatDescriptionGetStreamBasicDescription($0) }?
      .pointee.mSampleRate
    return rate == 44_100 ? 44_100 : 48_000
  }

  private func videoSettings(fps: Double) -> [String: Any] {
    [
      AVVideoCodecKey: AVVideoCodecType.h264,
      AVVideoWidthKey: request.width,
      AVVideoHeightKey: request.height,
      AVVideoColorPropertiesKey: [
        AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2,
        AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
        AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2,
      ],
      AVVideoCompressionPropertiesKey: [
        AVVideoAverageBitRateKey: request.videoBitrate,
        AVVideoProfileLevelKey: AVVideoProfileLevelH264High41,
        AVVideoMaxKeyFrameIntervalDurationKey: request.keyframeSeconds,
        AVVideoExpectedSourceFrameRateKey: Int(fps.rounded(.up)),
      ] as [String: Any],
    ]
  }

  /// Turns the picture upright, scales it, and brings any colour to BT.709.
  private func composition(for video: AVAssetTrack, duration: CMTime) async throws
    -> AVVideoComposition
  {
    let (size, transform) = try await video.load(.naturalSize, .preferredTransform)
    let target = CGSize(width: request.width, height: request.height)
    let layer = AVMutableVideoCompositionLayerInstruction(assetTrack: video)
    layer.setTransform(Self.fit(size, turned: transform, into: target), at: .zero)
    let instruction = AVMutableVideoCompositionInstruction()
    instruction.timeRange = CMTimeRange(start: .zero, duration: duration)
    instruction.layerInstructions = [layer]

    let composition = AVMutableVideoComposition()
    composition.renderSize = target
    composition.instructions = [instruction]
    composition.colorPrimaries = AVVideoColorPrimaries_ITU_R_709_2
    composition.colorTransferFunction = AVVideoTransferFunction_ITU_R_709_2
    composition.colorYCbCrMatrix = AVVideoYCbCrMatrix_ITU_R_709_2
    // Frames keep the source's own times. The fixed duration only counts where
    // the source has a hole; on its own it would repeat frames of a 24 fps clip.
    composition.sourceTrackIDForFrameTiming = video.trackID
    composition.frameDuration = CMTime(seconds: 1 / request.maxFps, preferredTimescale: 90_000)
    return composition
  }

  /// The source's own turn, then moved back to the corner and stretched to `target`.
  static func fit(_ size: CGSize, turned: CGAffineTransform, into target: CGSize)
    -> CGAffineTransform
  {
    let shown = CGRect(origin: .zero, size: size).applying(turned)
    return
      turned
      .concatenating(CGAffineTransform(translationX: -shown.minX, y: -shown.minY))
      .concatenating(
        CGAffineTransform(scaleX: target.width / shown.width, y: target.height / shown.height))
  }

  // MARK: - Copying

  private func copy(
    _ plan: Plan, from reader: AVAssetReader, to writer: AVAssetWriter, seconds: Double
  ) async throws {
    try checkStopped()
    guard writer.startWriting() else {
      throw VideoFailure.from(writer.error, fallback: .cannotEncode)
    }
    guard reader.startReading() else {
      let error = reader.error
      writer.cancelWriting()
      throw VideoFailure.from(error, fallback: .unsupportedSource)
    }
    let stoppedEarly = lock.withLock {
      self.reader = reader
      return stopped != nil
    }
    // A stop that came before `reader` was set could not reach it.
    if stoppedEarly { reader.cancelReading() }
    writer.startSession(atSourceTime: .zero)

    var progress = PercentSteps()
    async let pictures = pump(plan.video, reader: reader, writer: writer) { [onPercent] sample in
      let time = CMSampleBufferGetPresentationTimeStamp(sample).seconds
      if let percent = progress.next(
        fraction: time / seconds, at: Double(DispatchTime.now().uptimeNanoseconds) / 1e9)
      {
        onPercent(percent)
      }
      return try plan.keepsFrame(sample)
    }
    async let sounds = pump(plan.audio, reader: reader, writer: writer) { _ in true }
    let (pictureCount, soundCount) = await (pictures, sounds)

    lock.withLock { self.reader = nil }
    do {
      try checkStopped()
      if writer.status == .failed {
        throw VideoFailure.from(writer.error, fallback: .cannotEncode)
      }
      if reader.status == .failed { throw VideoFailure.from(reader.error, fallback: .unreadable) }
      guard pictureCount > 0 else { throw VideoFailure(.unreadable, "no frames") }
      if plan.audio != nil, soundCount == 0 { throw VideoFailure(.soundWouldBeLost, "no samples") }
    } catch {
      reader.cancelReading()
      writer.cancelWriting()
      throw error
    }
    lock.withLock { finishing = writer }
    await writer.finishWriting()
    guard writer.status == .completed else {
      try checkStopped()
      throw VideoFailure.from(writer.error, fallback: .cannotEncode)
    }
  }

  private static func isStandardRange(_ sample: CMSampleBuffer) -> Bool {
    guard let image = CMSampleBufferGetImageBuffer(sample),
      let curve = CVBufferCopyAttachment(image, kCVImageBufferTransferFunctionKey, nil)
    else { return false }
    return CFEqual(curve, kCVImageBufferTransferFunction_ITU_R_709_2)
  }

  /// Copies one track on its own queue and answers how many samples it wrote.
  private func pump(
    _ track: Track?, reader: AVAssetReader, writer: AVAssetWriter,
    keeps: @escaping (CMSampleBuffer) throws -> Bool
  ) async -> Int {
    guard let track else { return 0 }
    return await withCheckedContinuation { done in
      DispatchQueue(label: "justus.video.track", qos: .userInitiated).async {
        var written = 0
        var more = true
        while more, writer.status == .writing {
          guard track.input.isReadyForMoreMediaData else {
            // Polled rather than called back: a writer that fails, or a reader
            // that is stopped, may never call back.
            if reader.status == .cancelled || reader.status == .failed { break }
            Thread.sleep(forTimeInterval: 0.002)
            continue
          }
          // Each frame is let go before the next one is read.
          more = autoreleasepool {
            guard let sample = track.output.copyNextSampleBuffer() else { return false }
            guard CMSampleBufferGetNumSamples(sample) > 0 else { return true }
            do {
              guard try keeps(sample) else { return true }
              guard track.input.append(try track.finish(sample)) else { return false }
            } catch {
              self.fail(VideoFailure.from(error, fallback: .failed), reader)
              return false
            }
            written += 1
            self.lock.withLock { self.samplesWritten += 1 }
            return true
          }
        }
        // Lets the other track go on: the writer keeps the two side by side.
        if writer.status == .writing { track.input.markAsFinished() }
        done.resume(returning: written)
      }
    }
  }

  private func fail(_ failure: VideoFailure, _ reader: AVAssetReader) {
    lock.withLock { problem = problem ?? failure }
    reader.cancelReading()
  }
}
