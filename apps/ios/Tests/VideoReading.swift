import AVFoundation
import CoreGraphics
import CoreMedia
import Darwin
import Foundation

enum VideoReading {
  static func frameTimes(_ file: URL) async throws -> [Double] {
    let asset = AVURLAsset(url: file)
    guard let track = try await asset.loadTracks(withMediaType: .video).first else {
      throw fail("no video track")
    }
    let reader = try AVAssetReader(asset: asset)
    // Decoded: untouched samples carry the stored times, not the ones a player shows.
    let out = AVAssetReaderTrackOutput(
      track: track,
      outputSettings: [
        kCVPixelBufferPixelFormatTypeKey as String:
          kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
      ])
    reader.add(out)
    guard reader.startReading() else { throw reader.error ?? fail("reader did not start") }

    var times: [Double] = []
    while let sb = out.copyNextSampleBuffer() {
      if CMSampleBufferGetNumSamples(sb) == 0 { continue }
      times.append(CMSampleBufferGetPresentationTimeStamp(sb).seconds)
    }
    if reader.status == .failed { throw reader.error ?? fail("reader failed") }
    return times.sorted()
  }

  /// When the white corner of a generated clip is first shown, on the timeline a player follows.
  static func pictureStart(_ file: URL) async throws -> Double {
    for time in try await frameTimes(file) {
      if corners(try await image(file, at: time)).last == "white" { return time }
    }
    throw fail("no picture")
  }

  /// When the tone is first heard, on the timeline a player follows.
  static func soundStart(_ file: URL) async throws -> Double {
    let asset = AVURLAsset(url: file)
    let reader = try AVAssetReader(asset: asset)
    let output = AVAssetReaderAudioMixOutput(
      audioTracks: try await asset.loadTracks(withMediaType: .audio),
      audioSettings: [
        AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 48_000,
        AVNumberOfChannelsKey: 1, AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false,
        AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false,
      ])
    reader.add(output)
    guard reader.startReading() else { throw reader.error ?? fail("reader did not start") }
    while let sample = output.copyNextSampleBuffer() {
      guard let data = try CMSampleBufferGetDataBuffer(sample)?.dataBytes() else { continue }
      let loud = data.withUnsafeBytes { bytes in
        bytes.bindMemory(to: Int16.self).firstIndex { abs(Int($0)) > 4000 }
      }
      if let loud {
        return CMSampleBufferGetPresentationTimeStamp(sample).seconds + Double(loud) / 48_000
      }
    }
    throw fail("no sound")
  }

  static func image(_ file: URL, at seconds: Double) async throws -> CGImage {
    let gen = AVAssetImageGenerator(asset: AVURLAsset(url: file))
    gen.appliesPreferredTrackTransform = true
    gen.requestedTimeToleranceBefore = .zero
    gen.requestedTimeToleranceAfter = .zero
    let (image, _) = try await gen.image(at: CMTime(seconds: seconds, preferredTimescale: 90000))
    return image
  }

  /// Nearest named colour at 1/8 of the width and height in from each corner, order TL, TR, BL, BR.
  static func corners(_ image: CGImage) -> [String] {
    let w = image.width, h = image.height
    var px = [UInt8](repeating: 0, count: w * h * 4)
    let drawn = px.withUnsafeMutableBytes { raw -> Bool in
      guard let ctx = CGContext(
        data: raw.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
        space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
      ctx.draw(image, in: CGRect(x: 0, y: 0, width: CGFloat(w), height: CGFloat(h)))
      return true
    }
    guard drawn else { return [] }
    let xs = [w / 8, w - w / 8], ys = [h / 8, h - h / 8]
    let points = [(xs[0], ys[0]), (xs[1], ys[0]), (xs[0], ys[1]), (xs[1], ys[1])]
    return points.map { nearest(px, w, $0.0, $0.1) }
  }

  /// Highest absolute sample of the decoded LPCM, 0...1.
  static func soundPeak(_ file: URL) async throws -> Double {
    let asset = AVURLAsset(url: file)
    guard let track = try await asset.loadTracks(withMediaType: .audio).first else {
      throw fail("no audio track")
    }
    let reader = try AVAssetReader(asset: asset)
    let settings: [String: Any] = [
      AVFormatIDKey: kAudioFormatLinearPCM,
      AVLinearPCMBitDepthKey: 16,
      AVLinearPCMIsFloatKey: false,
      AVLinearPCMIsBigEndianKey: false,
      AVLinearPCMIsNonInterleaved: false,
    ]
    let out = AVAssetReaderTrackOutput(track: track, outputSettings: settings)
    reader.add(out)
    guard reader.startReading() else { throw reader.error ?? fail("reader did not start") }

    var peak = 0
    while let sb = out.copyNextSampleBuffer() {
      guard let bb = CMSampleBufferGetDataBuffer(sb) else { continue }
      let n = CMBlockBufferGetDataLength(bb)
      if n < 2 { continue }
      var samples = [Int16](repeating: 0, count: n / 2)
      let st = samples.withUnsafeMutableBytes { raw -> OSStatus in
        CMBlockBufferCopyDataBytes(bb, atOffset: 0, dataLength: n, destination: raw.baseAddress!)
      }
      guard st == kCMBlockBufferNoErr else { throw fail("copy failed \(st)") }
      for v in samples {
        peak = max(peak, abs(Int(v)))
      }
    }
    if reader.status == .failed { throw reader.error ?? fail("reader failed") }
    return min(1, Double(peak) / 32768)
  }

  /// Process memory footprint in bytes, or -1 if task_info fails.
  static func footprint() -> Int64 {
    var info = task_vm_info_data_t()
    var count = mach_msg_type_number_t(
      MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<integer_t>.size)
    let kr = withUnsafeMutablePointer(to: &info) { p -> kern_return_t in
      p.withMemoryRebound(to: integer_t.self,
                          capacity: MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<integer_t>.size) { ip in
        task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), ip, &count)
      }
    }
    return kr == KERN_SUCCESS ? Int64(info.phys_footprint) : -1
  }

  // MARK: - helpers

  private static let references: [(name: String, r: Double, g: Double, b: Double)] = [
    ("red", 255, 0, 0),
    ("green", 0, 255, 0),
    ("blue", 0, 0, 255),
    ("white", 255, 255, 255),
    ("black", 0, 0, 0),
    ("grey", 128, 128, 128),
  ]

  /// Average of a 5x5 patch at (x, y), matched to the nearest reference colour.
  private static func nearest(_ px: [UInt8], _ w: Int, _ x: Int, _ y: Int) -> String {
    var r = 0, g = 0, b = 0, n = 0
    for yy in (y - 2)...(y + 2) {
      for xx in (x - 2)...(x + 2) {
        let o = (yy * w + xx) * 4
        r += Int(px[o])
        g += Int(px[o + 1])
        b += Int(px[o + 2])
        n += 1
      }
    }
    let mr = Double(r) / Double(n)
    let mg = Double(g) / Double(n)
    let mb = Double(b) / Double(n)
    var best = references[0].name
    var bestD = Double.infinity
    for ref in references {
      let dr = mr - ref.r
      let dg = mg - ref.g
      let db = mb - ref.b
      let d = dr * dr + dg * dg + db * db
      if d < bestD {
        bestD = d
        best = ref.name
      }
    }
    return best
  }

  private static func fail(_ message: String) -> Error {
    NSError(domain: "VideoReading", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
  }
}

struct Mp4Boxes {
  let paths: [String]
  let profile: UInt8?
  let level: UInt8?

  private static let containers: Set<String> = ["moov", "trak", "mdia", "minf", "stbl", "edts", "dinf", "udta"]
  private static let sampleEntries: Set<String> = ["avc1", "avc3", "hvc1", "hev1"]

  /// Walks box headers only. Payloads are read only for avcC, and mdat is never touched.
  init(_ file: URL) throws {
    let fh = try FileHandle(forReadingFrom: file)
    defer { try? fh.close() }
    let total = try fh.seekToEnd()

    var paths: [String] = []
    var profile: UInt8? = nil
    var level: UInt8? = nil

    func visit(_ start: UInt64, _ end: UInt64, _ prefix: String) throws {
      var pos = start
      while pos + 8 <= end {
        try fh.seek(toOffset: pos)
        let head = [UInt8](try fh.read(upToCount: 16) ?? Data())
        guard head.count >= 8 else { return }
        var size = Mp4Boxes.be(head, 0, 4)
        let type = String(decoding: head[4..<8], as: UTF8.self)
        var header: UInt64 = 8
        if size == 1 {
          guard head.count >= 16 else { return }
          size = Mp4Boxes.be(head, 8, 8)
          header = 16
        } else if size == 0 {
          size = end - pos
        }
        guard size >= header else { return }
        let boxEnd = min(pos + size, end)
        let path = prefix.isEmpty ? type : prefix + "/" + type
        paths.append(path)

        let body = pos + header
        if Mp4Boxes.containers.contains(type) {
          try visit(body, boxEnd, path)
        } else if type == "stsd" {
          // version, flags and entry count come before the sample entries
          try visit(body + 8, boxEnd, path)
        } else if Mp4Boxes.sampleEntries.contains(type) {
          // VisualSampleEntry fields are 78 bytes before the child boxes
          try visit(body + 78, boxEnd, path)
        } else if type == "avcC", prefix.hasSuffix("stsd/avc1"), profile == nil, body + 4 <= boxEnd {
          try fh.seek(toOffset: body)
          let p = [UInt8](try fh.read(upToCount: 4) ?? Data())
          if p.count == 4 {
            profile = p[1]
            level = p[3]
          }
        }
        pos = boxEnd
      }
    }

    try visit(0, total, "")
    self.paths = paths
    self.profile = profile
    self.level = level
  }

  private static func be(_ b: [UInt8], _ at: Int, _ n: Int) -> UInt64 {
    var v: UInt64 = 0
    for i in 0..<n {
      v = v << 8 | UInt64(b[at + i])
    }
    return v
  }
}
