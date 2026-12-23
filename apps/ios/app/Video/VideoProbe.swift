import AVFoundation
import VideoToolbox

/// The facts about a picked video that decide how it is shrunk. A value the
/// file does not give is left nil, never guessed.
struct VideoFacts {
  var bytes: Int64
  var sha256: String
  var durationMs: Int
  /// As displayed, after the rotation is applied.
  var width: Int
  var height: Int
  var rotation: Int
  var codec: String
  var fps: Double
  /// The whole file, picture and sound, in bits a second.
  var bitrate: Int
  var hdr: Bool
  var hasTrimEdit: Bool
  var takenAt: String?
  var audioCodec: String?
  var audioChannels: Int?
  var keyframeGapMs: Int?
}

enum VideoProbe {
  static func facts(of file: URL) async throws -> VideoFacts {
    do {
      return try await read(file)
    } catch {
      throw VideoFailure.from(error, fallback: .unreadable)
    }
  }

  private static func read(_ file: URL) async throws -> VideoFacts {
    guard try !VideoStore.isCutOff(file) else { throw VideoFailure(.unreadable, "cut off") }
    let asset = AVURLAsset(
      url: file, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
    if try await asset.load(.hasProtectedContent) { throw VideoFailure(.copyProtected) }
    guard let video = try await asset.loadTracks(withMediaType: .video).first else {
      throw VideoFailure(.unsupportedSource, "no picture")
    }
    let (size, transform, fps, formats) = try await video.load(
      .naturalSize, .preferredTransform, .nominalFrameRate, .formatDescriptions)
    let traits = try await video.load(.mediaCharacteristics)
    let sound = try await soundTrack(of: asset)
    let seconds = try await asset.load(.duration).seconds
    guard seconds.isFinite, seconds > 0, let format = formats.first else {
      throw VideoFailure(.unreadable, "no length or format")
    }
    let shown = CGRect(origin: .zero, size: size).applying(transform)
    let bytes = VideoStore.size(of: file)
    let samples = sampleFacts(of: video)
    var facts = VideoFacts(
      bytes: bytes,
      sha256: try VideoStore.sha256(of: file),
      durationMs: Int((seconds * 1000).rounded()),
      width: Int(shown.width.rounded()),
      height: Int(shown.height.rounded()),
      rotation: rotation(of: transform),
      codec: codecName(CMFormatDescriptionGetMediaSubType(format)),
      fps: Double(fps),
      bitrate: Int(Double(bytes) * 8 / seconds),
      hdr: traits.contains(.containsHDRVideo),
      hasTrimEdit: try await hidesMedia(video: video, sound: sound))
    facts.keyframeGapMs = samples?.keyframeGapMs
    facts.takenAt = await takenAt(asset)
    if let sound {
      let description = try await sound.load(.formatDescriptions).first
      facts.audioCodec = description.map { codecName(CMFormatDescriptionGetMediaSubType($0)) }
      facts.audioChannels = description
        .flatMap { CMAudioFormatDescriptionGetStreamBasicDescription($0) }
        .map { Int($0.pointee.mChannelsPerFrame) }
    }
    return facts
  }

  /// The one sound track to keep. Newer iPhones add a spatial track beside the
  /// stereo one, so the first the system can decode wins. An empty track holds
  /// no sound to lose.
  static func soundTrack(of asset: AVAsset) async throws -> AVAssetTrack? {
    var undecodable: AVAssetTrack?
    for track in try await asset.loadTracks(withMediaType: .audio) {
      let (range, decodable) = try await track.load(.timeRange, .isDecodable)
      guard range.duration > .zero else { continue }
      if decodable { return track }
      undecodable = undecodable ?? track
    }
    return undecodable
  }

  static func rotation(of transform: CGAffineTransform) -> Int {
    let quarters = Int((atan2(transform.b, transform.a) / (.pi / 2)).rounded())
    return ((quarters % 4) + 4) % 4 * 90
  }

  private static func codecName(_ type: FourCharCode) -> String {
    let bytes = [24, 16, 8, 0].map { UInt8((type >> UInt32($0)) & 0xff) }
    let code = String(decoding: bytes, as: UTF8.self).trimmingCharacters(in: .whitespaces)
    switch code {
    case "avc1", "avc3": return "h264"
    case "hvc1", "hev1", "dvh1", "dvhe": return "hevc"
    case "av01": return "av1"
    case "vp09": return "vp9"
    case "aac", "mp4a": return "aac"
    default: return code
    }
  }

  /// True unless the timeline plays both tracks once, whole, at their own speed.
  static func hidesMedia(video: AVAssetTrack, sound: AVAssetTrack?) async throws -> Bool {
    let fps = Double(try await video.load(.nominalFrameRate))
    // A file may round its times, but a whole hidden frame is a trim.
    if try await hidesMedia(video, slack: fps > 0 ? 0.9 / fps : 0) { return true }
    guard let sound else { return false }
    // Hidden sound shorter than this is an encoder's padding.
    return try await hidesMedia(sound, slack: 0.1)
  }

  private static func hidesMedia(_ track: AVAssetTrack, slack: Double) async throws -> Bool {
    let shown = try await track.load(.segments).filter { !$0.isEmpty }
    guard shown.count == 1, let map = shown.first?.timeMapping else { return !shown.isEmpty }
    if abs(map.source.duration.seconds - map.target.duration.seconds) > 0.01 { return true }
    guard let media = sampleFacts(of: track) else { return false }
    return (map.source.start - media.start).seconds > slack
      || (media.end - map.source.end).seconds > slack
  }

  /// How long the last frame stays. A screen recording gets no new frames while
  /// nothing moves, and the writer may not keep that time.
  static func lastFrameSeconds(of track: AVAssetTrack) -> Double {
    sampleFacts(of: track).map { ($0.end - $0.lastFrom).seconds } ?? 0
  }

  /// The largest gap between keyframes, and where the stored media starts and ends.
  private static func sampleFacts(of track: AVAssetTrack) -> (
    keyframeGapMs: Int, start: CMTime, end: CMTime, lastFrom: CMTime
  )? {
    guard let cursor = track.makeSampleCursorAtFirstSampleInDecodeOrder() else { return nil }
    var keyframe = cursor.presentationTimeStamp
    var start = keyframe
    var end = keyframe
    var lastFrom = keyframe
    var gap = 0.0
    repeat {
      let time = cursor.presentationTimeStamp
      let length = cursor.currentSampleDuration
      start = min(start, time)
      lastFrom = max(lastFrom, time)
      end = max(end, length.isNumeric ? time + length : time)
      if cursor.currentSampleSyncInfo.sampleIsFullSync.boolValue {
        gap = max(gap, (time - keyframe).seconds)
        keyframe = time
      }
    } while cursor.stepInDecodeOrder(byCount: 1) == 1
    gap = max(gap, (end - keyframe).seconds)
    guard gap.isFinite else { return nil }
    return (Int((gap * 1000).rounded()), start, end, lastFrom)
  }

  /// `YYYY-MM-DDTHH:MM:SS[±HH:MM]`, the form photos use. The QuickTime tag
  /// holds the local time and its offset; the plain date is in UTC.
  private static func takenAt(_ asset: AVAsset) async -> String? {
    let items = (try? await asset.load(.metadata)) ?? []
    let tag = AVMetadataItem.metadataItems(
      from: items, filteredByIdentifier: .quickTimeMetadataCreationDate
    ).first
    if let tag, let text = try? await tag.load(.stringValue), let date = photoDate(text) {
      return date
    }
    guard let item = try? await asset.load(.creationDate),
      let date = try? await item.load(.dateValue),
      // An unset date reads as the format's own year zero, 1904.
      date.timeIntervalSince1970 > 0
    else { return nil }
    let utc = ISO8601DateFormatter()
    utc.formatOptions = [.withInternetDateTime]
    return utc.string(from: date).replacingOccurrences(of: "Z", with: "+00:00")
  }

  static func photoDate(_ text: String) -> String? {
    let pattern = #"^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d+)?(?:([+-]\d{2}):?(\d{2})|(Z))?$"#
    guard let match = try? NSRegularExpression(pattern: pattern)
      .firstMatch(in: text, range: NSRange(text.startIndex..., in: text))
    else { return nil }
    func part(_ index: Int) -> String? {
      Range(match.range(at: index), in: text).map { String(text[$0]) }
    }
    guard let time = part(1) else { return nil }
    if part(4) != nil { return time + "+00:00" }
    guard let hours = part(2), let minutes = part(3) else { return time }
    return "\(time)\(hours):\(minutes)"
  }

  /// Asked once: opening an encoder is the only honest answer, and it does not change.
  static let canEncode = (
    short720: encoderOpens(width: 1280, height: 720),
    short1080: encoderOpens(width: 1920, height: 1080)
  )

  private static func encoderOpens(width: Int32, height: Int32) -> Bool {
    var session: VTCompressionSession?
    let status = VTCompressionSessionCreate(
      allocator: nil, width: width, height: height, codecType: kCMVideoCodecType_H264,
      encoderSpecification: nil, imageBufferAttributes: nil, compressedDataAllocator: nil,
      outputCallback: nil, refcon: nil, compressionSessionOut: &session)
    guard status == noErr, let session else { return false }
    defer { VTCompressionSessionInvalidate(session) }
    let profile = VTSessionSetProperty(
      session, key: kVTCompressionPropertyKey_ProfileLevel,
      value: kVTProfileLevel_H264_High_4_1)
    return profile == noErr && VTCompressionSessionPrepareToEncodeFrames(session) == noErr
  }
}
