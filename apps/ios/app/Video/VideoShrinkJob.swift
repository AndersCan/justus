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
    /// For untouched samples: when the timeline first shows this track. They carry
    /// the times of the stored media, which can start later than the timeline does.
    var shownFrom: CMTime?
    /// Where in the stored media that is, when the track says so.
    var mediaStart: CMTime?
  }

  private struct Plan {
    var video: Track
    var audio: Track?
    /// False for a frame to leave out; throws when the frame cannot be used at all.
    var keepsFrame: (CMSampleBuffer) throws -> Bool = { _ in true }
  }

  private let source: URL
  private let folder: URL
  private let request: Request
  private let onPercent: (Int) -> Void

  /// Guards the values below: `stop` comes from another thread.
  private let lock = NSLock()
  private var stopped: VideoFailure.Code?
  private var wentToBackground = false
  private var reader: AVAssetReader?
  private var problem: VideoFailure?

  /// `folder` holds the output and the poster, and temporary files while the job runs.
  init(source: URL, folder: URL, request: Request, onPercent: @escaping (Int) -> Void) {
    self.source = source
    self.folder = folder
    self.request = request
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

  func run() async -> Result<Output, VideoFailure> {
    let started = Date()
    let file = folder.appendingPathComponent("output.mp4")
    let poster = folder.appendingPathComponent("poster.jpg")
    // A stopped writer leaves its own temporary file behind, so it gets a folder to empty.
    let scratch = folder.appendingPathComponent("scratch", isDirectory: true)
    defer { try? FileManager.default.removeItem(at: scratch) }
    do {
      try? FileManager.default.removeItem(at: file)
      try FileManager.default.createDirectory(at: scratch, withIntermediateDirectories: true)
      try await write(to: file, scratch: scratch)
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
  }

  // MARK: - Setting up

  private func write(to file: URL, scratch: URL) async throws {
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
  }

  /// Twice the finished file: the writer rewrites it to put the index first.
  private func expectedBytes(seconds: Double) -> Int64 {
    if request.mode == .remux { return VideoStore.size(of: source) * 2 }
    let bits = Double(request.videoBitrate + request.audioBitrate) * seconds
    return Int64(bits / 8 * 1.1 * 2) + 131_072
  }

  private func remuxPlan(video: AVAssetTrack, sound: AVAssetTrack?) async throws -> Plan {
    func untouched(_ track: AVAssetTrack, _ type: AVMediaType) async throws -> Track {
      let (formats, segments) = try await track.load(.formatDescriptions, .segments)
      let map = segments.first { !$0.isEmpty }?.timeMapping
      return Track(
        output: AVAssetReaderTrackOutput(track: track, outputSettings: nil),
        input: AVAssetWriterInput(
          mediaType: type, outputSettings: nil, sourceFormatHint: formats.first),
        shownFrom: map?.target.start ?? .zero,
        // Reordered frames start late by a frame or two. Sound says it on the sample itself.
        mediaStart: type == .video ? map?.source.start : nil)
    }
    var plan = Plan(video: try await untouched(video, .video))
    plan.video.input.transform = try await video.load(.preferredTransform)
    if let sound { plan.audio = try await untouched(sound, .audio) }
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
    guard request.maxFps > 0, request.width > 0, request.height > 0, request.width % 2 == 0, request.height % 2 == 0,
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

    let problem = lock.withLock {
      self.reader = nil
      return self.problem
    }
    do {
      try checkStopped()
      if let problem { throw problem }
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
    await writer.finishWriting()
    guard writer.status == .completed else {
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
        var shift: CMTime?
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
            } catch {
              self.fail(VideoFailure.from(error, fallback: .failed), reader)
              return false
            }
            if shift == nil { shift = Self.shift(of: track, first: sample) }
            guard let ready = Self.moved(sample, by: shift ?? .zero) else {
              self.fail(VideoFailure(.failed, "sample times"), reader)
              return false
            }
            guard track.input.append(ready) else { return false }
            written += 1
            return true
          }
        }
        // Lets the other track go on: the writer keeps the two side by side.
        if writer.status == .writing { track.input.markAsFinished() }
        done.resume(returning: written)
      }
    }
  }

  /// How far the stored times of a track run ahead of the timeline.
  private static func shift(of track: Track, first sample: CMSampleBuffer) -> CMTime {
    guard let shownFrom = track.shownFrom else { return .zero }
    if let mediaStart = track.mediaStart { return mediaStart - shownFrom }
    // An encoder's lead-in is stored but not heard, and marked for trimming.
    let trim = CMGetAttachment(
      sample, key: kCMSampleBufferAttachmentKey_TrimDurationAtStart, attachmentModeOut: nil)
    let lead = trim.map { CMTimeMakeFromDictionary(($0 as! CFDictionary)) } ?? .zero
    return CMSampleBufferGetPresentationTimeStamp(sample) + lead - shownFrom
  }

  private static func moved(_ sample: CMSampleBuffer, by shift: CMTime) -> CMSampleBuffer? {
    guard shift.isNumeric, shift != .zero else { return sample }
    guard var timing = try? sample.sampleTimingInfos() else { return nil }
    for index in timing.indices {
      timing[index].presentationTimeStamp = timing[index].presentationTimeStamp - shift
      if timing[index].decodeTimeStamp.isNumeric {
        timing[index].decodeTimeStamp = timing[index].decodeTimeStamp - shift
      }
    }
    return try? CMSampleBuffer(copying: sample, withNewTiming: timing)
  }

  private func fail(_ failure: VideoFailure, _ reader: AVAssetReader) {
    lock.withLock { problem = problem ?? failure }
    reader.cancelReading()
  }
}
