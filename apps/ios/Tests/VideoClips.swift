import AudioToolbox
import AVFoundation
import CoreMedia
import CoreVideo
import Foundation
import VideoToolbox

struct ClipSpec {
  var width = 1280, height = 720      // stored pixels, before the turn
  var fps = 30.0, seconds = 2.0
  var hlg = false                     // 10-bit HEVC, BT.2020 HLG
  var turn = 0                        // 0, 90, 180, 270 (preferredTransform)
  var sound = true                    // 440 Hz sine, AAC stereo 48 kHz
  var blackSeconds = 0.0              // black at the start
  var quietSeconds = 0.0              // no tone at the start
  var location = false                // quickTimeMetadataLocationISO6709 "+59.9139+010.7522/"
  var takenAt: String? = nil          // quickTimeMetadataCreationDate
  var indexFirst = false              // opens although its end is missing
  var soundSeconds: Double? = nil     // sound that ends before the picture
  var noisy = false                   // random blocks every frame
  var grain = false                   // random dots every frame, so the file is large; 8-bit only
}

struct ClipSkip: Error { let reason: String }   // the simulator cannot write this kind

private typealias Rect = (x0: Int, y0: Int, x1: Int, y1: Int)

enum VideoClips {
  private static let audioRate = 48000

  static func make(_ spec: ClipSpec, in dir: URL) async throws -> URL {
    let url = dir.appendingPathComponent("clip-\(UUID().uuidString).mov")
    let writer = try AVAssetWriter(outputURL: url, fileType: .mov)
    writer.shouldOptimizeForNetworkUse = spec.indexFirst
    let w = spec.width, h = spec.height
    let c = Coder(hlg: spec.hlg)
    let frames = Int((spec.seconds * spec.fps).rounded())
    let audioTotal = Int(((spec.soundSeconds ?? spec.seconds) * Double(audioRate)).rounded())

    let vSettings = videoSettings(spec)
    guard writer.canApply(outputSettings: vSettings, forMediaType: .video) else {
      throw failure(writer, hlg: spec.hlg)
    }
    let vIn = AVAssetWriterInput(mediaType: .video, outputSettings: vSettings)
    vIn.expectsMediaDataInRealTime = false
    vIn.transform = turnTransform(spec.turn, w, h)
    guard writer.canAdd(vIn) else { throw failure(writer, hlg: spec.hlg) }
    writer.add(vIn)

    let attrs: [String: Any] = [
      kCVPixelBufferPixelFormatTypeKey as String: c.pixelFormat,
      kCVPixelBufferWidthKey as String: w,
      kCVPixelBufferHeightKey as String: h,
    ]
    let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: vIn, sourcePixelBufferAttributes: attrs)

    var aIn: AVAssetWriterInput? = nil
    var afd: CMAudioFormatDescription? = nil
    if spec.sound {
      let fd = try audioFormat()
      let audioSettings: [String: Any] = [
        AVFormatIDKey: kAudioFormatMPEG4AAC,
        AVNumberOfChannelsKey: 2,
        AVSampleRateKey: audioRate,
        AVEncoderBitRateKey: 128000,
      ]
      let input = AVAssetWriterInput(mediaType: .audio, outputSettings: audioSettings, sourceFormatHint: fd)
      input.expectsMediaDataInRealTime = false
      guard writer.canAdd(input) else { throw failure(writer, hlg: spec.hlg) }
      writer.add(input)
      aIn = input
      afd = fd
    }

    writer.metadata = metadata(spec)
    guard writer.startWriting() else { throw failure(writer, hlg: spec.hlg) }
    writer.startSession(atSourceTime: .zero)
    guard let pool = adaptor.pixelBufferPool else {
      let err = failure(writer, hlg: spec.hlg)
      writer.cancelWriting()
      throw err
    }
    let painter = Painter(spec)

    var vIdx = 0, aIdx = 0
    var vEnded = false
    var aEnded = aIn == nil
    var failed = false
    while writer.status == .writing {
      if !vEnded && vIdx >= frames {
        vIn.markAsFinished()
        vEnded = true
      }
      if let a = aIn, !aEnded, aIdx >= audioTotal {
        a.markAsFinished()
        aEnded = true
      }
      if vEnded && aEnded { break }

      let vOK = !vEnded && vIn.isReadyForMoreMediaData
      let aOK = !aEnded && (aIn?.isReadyForMoreMediaData ?? false)
      let vTime = Double(vIdx) / spec.fps
      let aTime = Double(aIdx) / Double(audioRate)

      if vOK && (!aOK || vTime <= aTime) {
        let ok = autoreleasepool { () -> Bool in
          var pb: CVPixelBuffer? = nil
          guard CVPixelBufferPoolCreatePixelBuffer(nil, pool, &pb) == kCVReturnSuccess,
                let buf = pb else { return false }
          guard painter.draw(buf, frame: vIdx) else { return false }
          return adaptor.append(buf, withPresentationTime: CMTime(seconds: vTime, preferredTimescale: 90000))
        }
        if !ok {
          failed = true
          break
        }
        vIdx += 1
      } else if aOK, let a = aIn, let fd = afd {
        let n = min(1024, audioTotal - aIdx)
        guard let sb = audioBuffer(fd, from: aIdx, count: n, quiet: spec.quietSeconds), a.append(sb) else {
          failed = true
          break
        }
        aIdx += n
      } else {
        try await Task.sleep(nanoseconds: 1_000_000)
      }
    }

    if failed || writer.status != .writing {
      let err = failure(writer, hlg: spec.hlg)
      writer.cancelWriting()
      throw err
    }
    await withCheckedContinuation { (k: CheckedContinuation<Void, Never>) in
      writer.finishWriting { k.resume() }
    }
    guard writer.status == .completed else { throw failure(writer, hlg: spec.hlg) }
    return url
  }

  /// Only the movie header is rewritten: the samples all stay and the edit list hides or slows them.
  static func edited(_ clip: URL, in dir: URL, _ change: (AVMutableMovie) -> Void) async throws -> URL {
    let out = dir.appendingPathComponent("edited-\(UUID().uuidString).mov")
    try FileManager.default.copyItem(at: clip, to: out)
    let movie = try AVMutableMovie(url: out, options: nil, error: ())
    change(movie)
    try movie.writeHeader(to: out, fileType: .mov, options: .addMovieHeaderToDestination)
    return out
  }

  /// The clip with a unit of text beside the picture in every frame, as some cameras write it.
  static func withText(_ text: String, in clip: URL, to out: URL) async throws {
    let asset = AVURLAsset(url: clip)
    let tracks = try await asset.loadTracks(withMediaType: .video)
    guard let track = tracks.first else { throw fail("no video track") }
    let reader = try AVAssetReader(asset: asset)
    let output = AVAssetReaderTrackOutput(track: track, outputSettings: nil)
    reader.add(output)
    let writer = try AVAssetWriter(outputURL: out, fileType: .mp4)
    let format = try await track.load(.formatDescriptions).first
    let input = AVAssetWriterInput(mediaType: .video, outputSettings: nil, sourceFormatHint: format)
    writer.add(input)
    guard reader.startReading(), writer.startWriting() else { throw fail("copy did not start") }
    writer.startSession(atSourceTime: .zero)
    // Type 5 is free text after a 16-byte name.
    let payload = [UInt8](repeating: 7, count: 16) + Array(text.utf8)
    let unit = [6, 5, UInt8(payload.count)] + payload + [0x80]
    while let sample = output.copyNextSampleBuffer() {
      if CMSampleBufferGetNumSamples(sample) == 0 { continue }
      while !input.isReadyForMoreMediaData { try await Task.sleep(nanoseconds: 1_000_000) }
      let changed = try SampleCopy.rewritten(sample) { frame, lengthBytes in
        let length = (0..<lengthBytes).reversed().map { UInt8(unit.count >> ($0 * 8) & 0xff) }
        return Data(length + unit) + frame
      }
      guard input.append(changed) else { throw fail("append") }
    }
    input.markAsFinished()
    await writer.finishWriting()
    guard writer.status == .completed else { throw writer.error ?? fail("text clip") }
  }

  /// The picture of a 30 fps clip, with a last frame that stays, as in a screen recording.
  static func withLastFrame(staying stays: Double, in clip: URL, to out: URL) async throws {
    let asset = AVURLAsset(url: clip)
    let tracks = try await asset.loadTracks(withMediaType: .video)
    guard let track = tracks.first else { throw fail("no video track") }
    let (range, formats) = try await track.load(.timeRange, .formatDescriptions)
    let reader = try AVAssetReader(asset: asset)
    let output = AVAssetReaderTrackOutput(track: track, outputSettings: nil)
    reader.add(output)
    let writer = try AVAssetWriter(outputURL: out, fileType: .mp4)
    let input = AVAssetWriterInput(
      mediaType: .video, outputSettings: nil, sourceFormatHint: formats.first)
    writer.add(input)
    guard reader.startReading(), writer.startWriting() else { throw fail("copy did not start") }
    writer.startSession(atSourceTime: .zero)
    var end = range.end
    while let sample = output.copyNextSampleBuffer() {
      if CMSampleBufferGetNumSamples(sample) == 0 { continue }
      while !input.isReadyForMoreMediaData { try await Task.sleep(nanoseconds: 1_000_000) }
      var timing = try sample.sampleTimingInfos()
      for index in timing.indices
      where (range.end - timing[index].presentationTimeStamp).seconds < 0.05 {
        timing[index].duration = CMTime(seconds: stays, preferredTimescale: 90_000)
        end = timing[index].presentationTimeStamp + timing[index].duration
      }
      let changed = try CMSampleBuffer(copying: sample, withNewTiming: timing)
      guard input.append(changed) else { throw fail("append") }
    }
    writer.endSession(atSourceTime: end)
    await writer.finishWriting()
    guard writer.status == .completed else { throw writer.error ?? fail("long last frame") }
  }

  /// Names of the stored corners (TL red, TR green, BL blue, BR white) after the turn, in order TL, TR, BL, BR.
  static func displayedCorners(turn: Int) -> [String] {
    let names = ["red", "green", "blue", "white"]   // stored TL, TR, BL, BR
    let clockwise = [1, 3, 0, 2]                    // index TL 0, TR 1, BL 2, BR 3
    var out = [String](repeating: "", count: 4)
    for s in 0..<4 {
      var p = s
      for _ in 0..<quarters(turn) { p = clockwise[p] }
      out[p] = names[s]
    }
    return out
  }

  // MARK: - helpers

  private static func quarters(_ turn: Int) -> Int {
    ((turn / 90) % 4 + 4) % 4
  }

  private static func turnTransform(_ turn: Int, _ w: Int, _ h: Int) -> CGAffineTransform {
    switch quarters(turn) {
    case 1: return CGAffineTransform(a: 0, b: 1, c: -1, d: 0, tx: CGFloat(h), ty: 0)
    case 2: return CGAffineTransform(a: -1, b: 0, c: 0, d: -1, tx: CGFloat(w), ty: CGFloat(h))
    case 3: return CGAffineTransform(a: 0, b: -1, c: 1, d: 0, tx: 0, ty: CGFloat(w))
    default: return .identity
    }
  }

  private static func videoSettings(_ spec: ClipSpec) -> [String: Any] {
    if spec.hlg {
      return [
        AVVideoCodecKey: AVVideoCodecType.hevc,
        AVVideoWidthKey: spec.width,
        AVVideoHeightKey: spec.height,
        AVVideoColorPropertiesKey: [
          AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_2020,
          AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_2100_HLG,
          AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_2020,
        ],
        AVVideoCompressionPropertiesKey: [
          AVVideoProfileLevelKey: kVTProfileLevel_HEVC_Main10_AutoLevel as String,
        ],
      ]
    }
    return [
      AVVideoCodecKey: AVVideoCodecType.h264,
      AVVideoWidthKey: spec.width,
      AVVideoHeightKey: spec.height,
      AVVideoColorPropertiesKey: [
        AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2,
        AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
        AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2,
      ],
    ]
  }

  private static func metadata(_ spec: ClipSpec) -> [AVMetadataItem] {
    var items: [AVMetadataItem] = []
    if spec.location {
      items.append(meta(AVMetadataKey.quickTimeMetadataKeyLocationISO6709, "+59.9139+010.7522/"))
    }
    if let when = spec.takenAt {
      items.append(meta(AVMetadataKey.quickTimeMetadataKeyCreationDate, when))
    }
    return items
  }

  private static func meta(_ key: AVMetadataKey, _ value: String) -> AVMetadataItem {
    let item = AVMutableMetadataItem()
    item.keySpace = .quickTimeMetadata
    item.key = key.rawValue as NSString
    item.value = value as NSString
    return item
  }

  private static func audioFormat() throws -> CMAudioFormatDescription {
    var asbd = AudioStreamBasicDescription(
      mSampleRate: Float64(audioRate),
      mFormatID: kAudioFormatLinearPCM,
      mFormatFlags: kAudioFormatFlagIsSignedInteger | kAudioFormatFlagIsPacked,
      mBytesPerPacket: 4,
      mFramesPerPacket: 1,
      mBytesPerFrame: 4,
      mChannelsPerFrame: 2,
      mBitsPerChannel: 16,
      mReserved: 0)
    var fd: CMAudioFormatDescription? = nil
    let st = CMAudioFormatDescriptionCreate(
      allocator: nil, asbd: &asbd, layoutSize: 0, layout: nil,
      magicCookieSize: 0, magicCookie: nil, extensions: nil, formatDescriptionOut: &fd)
    guard st == noErr, let f = fd else {
      throw NSError(domain: "VideoClips", code: Int(st))
    }
    return f
  }

  /// One block of 16-bit stereo LPCM, `count` frames starting at frame `start`.
  private static func audioBuffer(_ fd: CMAudioFormatDescription, from start: Int, count n: Int, quiet: Double) -> CMSampleBuffer? {
    let bytes = n * 4
    var block: CMBlockBuffer? = nil
    let st1 = CMBlockBufferCreateWithMemoryBlock(
      allocator: nil, memoryBlock: nil, blockLength: bytes, blockAllocator: nil,
      customBlockSource: nil, offsetToData: 0, dataLength: bytes,
      flags: kCMBlockBufferAssureMemoryNowFlag, blockBufferOut: &block)
    guard st1 == noErr, let bb = block else { return nil }

    var pcm = [Int16](repeating: 0, count: n * 2)
    for i in 0..<n {
      let t = Double(start + i) / Double(audioRate)
      let s = t < quiet ? 0 : Int16(sin(2 * Double.pi * 440 * t) * 16000)
      pcm[2 * i] = s
      pcm[2 * i + 1] = s
    }
    let st2 = pcm.withUnsafeBytes { raw -> OSStatus in
      CMBlockBufferReplaceDataBytes(with: raw.baseAddress!, blockBuffer: bb,
                                    offsetIntoDestination: 0, dataLength: bytes)
    }
    guard st2 == noErr else { return nil }

    var sb: CMSampleBuffer? = nil
    let st3 = CMAudioSampleBufferCreateReadyWithPacketDescriptions(
      allocator: nil, dataBuffer: bb, formatDescription: fd, sampleCount: n,
      presentationTimeStamp: CMTime(value: CMTimeValue(start), timescale: CMTimeScale(audioRate)),
      packetDescriptions: nil, sampleBufferOut: &sb)
    return st3 == noErr ? sb : nil
  }

  private static func failure(_ writer: AVAssetWriter, hlg: Bool) -> Error {
    let e = (writer.error as NSError?) ?? NSError(domain: "VideoClips", code: 0)
    if hlg {
      return ClipSkip(reason: "hlg writer \(e.domain) \(e.code)")
    }
    return e
  }

  private static func fail(_ message: String) -> Error {
    NSError(domain: "VideoClips", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
  }
}

// MARK: - pixel code

private struct Coder {
  let hlg: Bool

  var bps: Int { hlg ? 2 : 1 }            // bytes per sample
  var scale: Int { hlg ? 4 : 1 }          // 10-bit codes are 8-bit codes times 4
  var yOff: Int { 16 * scale }
  var yRange: Int { 219 * scale }
  var mid: Int { 128 * scale }

  var pixelFormat: OSType {
    hlg ? kCVPixelFormatType_420YpCbCr10BiPlanarVideoRange
        : kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
  }

  /// Video-range Y'CbCr codes for an RGB colour with components in 0...1.
  func code(_ r: Double, _ g: Double, _ b: Double) -> (y: Int, cb: Int, cr: Int) {
    let kr = hlg ? 0.2627 : 0.2126
    let kb = hlg ? 0.0593 : 0.0722
    let kg = 1 - kr - kb
    let luma = kr * r + kg * g + kb * b
    let cb = (b - luma) / (2 * (1 - kb))
    let cr = (r - luma) / (2 * (1 - kr))
    let s = Double(scale)
    let yv = 16 * s + 219 * s * luma
    let cbv = 128 * s + 224 * s * cb
    let crv = 128 * s + 224 * s * cr
    return (Int(yv.rounded()), Int(cbv.rounded()), Int(crv.rounded()))
  }

  /// Writes one sample at byte offset `at`; 10-bit codes go out as 16-bit little-endian, value << 6.
  func put(_ p: UnsafeMutableRawPointer, _ at: Int, _ v: Int) {
    if bps == 1 {
      p.storeBytes(of: UInt8(v), toByteOffset: at, as: UInt8.self)
    } else {
      p.storeBytes(of: UInt16(v << 6).littleEndian, toByteOffset: at, as: UInt16.self)
    }
  }
}

private final class Planes {
  let y: UnsafeMutableRawPointer
  let c: UnsafeMutableRawPointer

  init(_ w: Int, _ h: Int, _ bps: Int) {
    y = UnsafeMutableRawPointer.allocate(byteCount: w * h * bps, alignment: 16)
    c = UnsafeMutableRawPointer.allocate(byteCount: w * (h / 2) * bps, alignment: 16)
  }

  deinit {
    y.deallocate()
    c.deallocate()
  }
}

private func cornerRects(_ w: Int, _ h: Int) -> [Rect] {
  let qw = w / 4, qh = h / 4
  return [
    (x0: 0, y0: 0, x1: qw, y1: qh),
    (x0: w - qw, y0: 0, x1: w, y1: qh),
    (x0: 0, y0: h - qh, x1: qw, y1: h),
    (x0: w - qw, y0: h - qh, x1: w, y1: h),
  ]
}

private func overlaps(_ a: Rect, _ b: Rect) -> Bool {
  a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0
}

/// Luma samples of a rect (pixel coordinates); `pitch` is the plane's bytes per row.
private func fillLuma(_ p: UnsafeMutableRawPointer, _ pitch: Int, _ c: Coder, _ r: Rect, _ v: Int) {
  for y in r.y0..<r.y1 {
    // Debug builds are slow at one pixel at a time.
    if c.bps == 1 {
      memset(p + y * pitch + r.x0, Int32(v), r.x1 - r.x0)
      continue
    }
    for x in r.x0..<r.x1 {
      c.put(p, y * pitch + x * c.bps, v)
    }
  }
}

/// Chroma pairs covering a rect given in luma pixel coordinates.
private func fillChroma(_ p: UnsafeMutableRawPointer, _ pitch: Int, _ c: Coder, _ r: Rect, _ cb: Int, _ cr: Int) {
  for cy in (r.y0 / 2)..<(r.y1 / 2) {
    for cx in (r.x0 / 2)..<(r.x1 / 2) {
      let at = cy * pitch + cx * 2 * c.bps
      c.put(p, at, cb)
      c.put(p, at + c.bps, cr)
    }
  }
}

/// A full frame in plane layout (no row padding): flat luma, neutral chroma, optional corners.
private func makeBase(_ c: Coder, _ w: Int, _ h: Int, luma: Int, corners: Bool) -> Planes {
  let p = Planes(w, h, c.bps)
  let pitch = w * c.bps
  let full: Rect = (x0: 0, y0: 0, x1: w, y1: h)
  fillLuma(p.y, pitch, c, full, luma)
  fillChroma(p.c, pitch, c, full, c.mid, c.mid)
  if corners {
    let colours = [c.code(1, 0, 0), c.code(0, 1, 0), c.code(0, 0, 1), c.code(1, 1, 1)]
    for (rect, col) in zip(cornerRects(w, h), colours) {
      fillLuma(p.y, pitch, c, rect, col.y)
      fillChroma(p.c, pitch, c, rect, col.cb, col.cr)
    }
  }
  return p
}

private final class Painter {
  let c: Coder
  let w: Int, h: Int
  let fps: Double
  let blackSeconds: Double
  let noisy: Bool
  let grain: Bool
  let normal: Planes
  let black: Planes?
  let corners: [Rect]
  let side: Int
  let blackY: Int
  var rng: UInt64 = 0x9E37_79B9_7F4A_7C15

  init(_ spec: ClipSpec) {
    let cc = Coder(hlg: spec.hlg)
    let ww = spec.width, hh = spec.height
    c = cc
    w = ww
    h = hh
    fps = spec.fps
    blackSeconds = spec.blackSeconds
    noisy = spec.noisy
    grain = spec.grain
    corners = cornerRects(ww, hh)
    side = max(4, hh / 10) & ~1
    blackY = cc.code(0, 0, 0).y
    normal = makeBase(cc, ww, hh, luma: cc.code(0.5, 0.5, 0.5).y, corners: true)
    black = spec.blackSeconds > 0 ? makeBase(cc, ww, hh, luma: cc.code(0, 0, 0).y, corners: false) : nil
  }

  /// Fills a pool buffer for frame `n`. Returns false if the buffer has no planes.
  func draw(_ pb: CVPixelBuffer, frame n: Int) -> Bool {
    guard CVPixelBufferLockBaseAddress(pb, []) == kCVReturnSuccess else { return false }
    defer { CVPixelBufferUnlockBaseAddress(pb, []) }
    guard let dy = CVPixelBufferGetBaseAddressOfPlane(pb, 0),
          let dc = CVPixelBufferGetBaseAddressOfPlane(pb, 1) else { return false }
    let pitchY = CVPixelBufferGetBytesPerRowOfPlane(pb, 0)
    let pitchC = CVPixelBufferGetBytesPerRowOfPlane(pb, 1)

    let isBlack = Double(n) / fps < blackSeconds
    let src = isBlack ? (black ?? normal) : normal
    let rowBytes = w * c.bps
    for r in 0..<h {
      memcpy(dy + r * pitchY, src.y + r * rowBytes, rowBytes)
    }
    for r in 0..<(h / 2) {
      memcpy(dc + r * pitchC, src.c + r * rowBytes, rowBytes)
    }
    if !isBlack {
      if noisy { drawNoise(dy, pitchY) }
      if grain { drawGrain(dy, pitchY) }
      drawSquare(dy, pitchY, n)
    }
    return true
  }

  private func randomLuma() -> Int {
    rng ^= rng << 13
    rng ^= rng >> 7
    rng ^= rng << 17
    return c.yOff + Int(rng % UInt64(c.yRange))
  }

  /// Random 4x4 luma blocks over the whole picture.
  private func drawGrain(_ dy: UnsafeMutableRawPointer, _ pitch: Int) {
    for y in stride(from: 0, to: h - 3, by: 4) {
      let row = dy + y * pitch
      for x in stride(from: 0, to: w - 3, by: 4) {
        let fourPixels = UInt32(randomLuma()) &* 0x0101_0101
        row.storeBytes(of: fourPixels, toByteOffset: x, as: UInt32.self)
      }
      for line in 1..<4 {
        memcpy(row + line * pitch, row, w)
      }
    }
  }

  /// Random 32x32 luma blocks, skipped where they would touch a corner.
  private func drawNoise(_ dy: UnsafeMutableRawPointer, _ pitch: Int) {
    for by in stride(from: 0, to: h, by: 32) {
      for bx in stride(from: 0, to: w, by: 32) {
        let v = randomLuma()
        let r: Rect = (x0: bx, y0: by, x1: min(bx + 32, w), y1: min(by + 32, h))
        if corners.allSatisfy({ !overlaps(r, $0) }) {
          fillLuma(dy, pitch, c, r, v)
        }
      }
    }
  }

  /// Black square on the middle row, moving 8 pixels per frame.
  private func drawSquare(_ dy: UnsafeMutableRawPointer, _ pitch: Int, _ n: Int) {
    let x0 = (n * 8) % (w - side)
    let y0 = (h - side) / 2
    let r: Rect = (x0: x0, y0: y0, x1: x0 + side, y1: y0 + side)
    fillLuma(dy, pitch, c, r, blackY)
  }
}
