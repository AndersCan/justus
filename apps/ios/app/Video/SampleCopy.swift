import AVFoundation

/// Changes to stored samples that go into a new file without being encoded again.
enum SampleCopy {
  /// The frames of an H.264 sample without the text stored beside the picture.
  static func pictureOnly(_ sample: CMSampleBuffer) throws -> CMSampleBuffer {
    try rewritten(sample) { frame, lengthBytes in
      guard let picture = PictureUnits.only(in: frame, lengthBytes: lengthBytes) else {
        throw VideoFailure(.unreadable, "a frame is cut off")
      }
      return picture
    }
  }

  /// `change` gets each frame and the size of the length before each of its units.
  static func rewritten(
    _ sample: CMSampleBuffer, _ change: (Data, Int) throws -> Data
  ) throws -> CMSampleBuffer {
    guard let format = CMSampleBufferGetFormatDescription(sample),
      let block = CMSampleBufferGetDataBuffer(sample)
    else { throw VideoFailure(.unsupportedSource, "sample without data") }
    var lengthBytes: Int32 = 0
    let known = CMVideoFormatDescriptionGetH264ParameterSetAtIndex(
      format, parameterSetIndex: 0, parameterSetPointerOut: nil, parameterSetSizeOut: nil,
      parameterSetCountOut: nil, nalUnitHeaderLengthOut: &lengthBytes)
    guard known == noErr else { throw VideoFailure(.unsupportedSource, "not H.264") }

    let stored = try block.dataBytes()
    var data = Data(capacity: stored.count)
    var sizes: [Int] = []
    var at = stored.startIndex
    for index in 0..<CMSampleBufferGetNumSamples(sample) {
      let end = at + CMSampleBufferGetSampleSize(sample, at: index)
      guard end <= stored.endIndex else { throw VideoFailure(.unreadable, "sample sizes") }
      let frame = try change(stored.subdata(in: at..<end), Int(lengthBytes))
      data.append(frame)
      sizes.append(frame.count)
      at = end
    }
    guard data != stored else { return sample }
    return try remade(sample, format: format, data: data, sizes: sizes)
  }

  private static func remade(
    _ sample: CMSampleBuffer, format: CMFormatDescription, data: Data, sizes: [Int]
  ) throws -> CMSampleBuffer {
    var block: CMBlockBuffer?
    var status = CMBlockBufferCreateWithMemoryBlock(
      allocator: nil, memoryBlock: nil, blockLength: data.count, blockAllocator: nil,
      customBlockSource: nil, offsetToData: 0, dataLength: data.count,
      flags: kCMBlockBufferAssureMemoryNowFlag, blockBufferOut: &block)
    guard status == noErr, let block else { throw VideoFailure(.failed, "block \(status)") }
    status = data.withUnsafeBytes { raw in
      guard let bytes = raw.baseAddress else { return kCMBlockBufferBadLengthParameterErr }
      return CMBlockBufferReplaceDataBytes(
        with: bytes, blockBuffer: block, offsetIntoDestination: 0, dataLength: data.count)
    }
    guard status == noErr else { throw VideoFailure(.failed, "block bytes \(status)") }

    let timing = try sample.sampleTimingInfos()
    var made: CMSampleBuffer?
    status = CMSampleBufferCreateReady(
      allocator: nil, dataBuffer: block, formatDescription: format, sampleCount: sizes.count,
      sampleTimingEntryCount: timing.count, sampleTimingArray: timing,
      sampleSizeEntryCount: sizes.count, sampleSizeArray: sizes, sampleBufferOut: &made)
    guard status == noErr, let made else { throw VideoFailure(.failed, "sample \(status)") }
    try copyFrameMarks(from: sample, to: made)
    return made
  }

  /// The marks say which frames are keyframes; without them every frame counts as one.
  private static func copyFrameMarks(from sample: CMSampleBuffer, to made: CMSampleBuffer) throws {
    guard
      let marks = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false)
        as NSArray?
    else { return }
    let fresh = CMSampleBufferGetSampleAttachmentsArray(made, createIfNecessary: true) as NSArray?
    for (index, mark) in marks.enumerated() {
      guard let mark = mark as? [AnyHashable: Any],
        let target = fresh?[index] as? NSMutableDictionary
      else { throw VideoFailure(.failed, "frame marks") }
      target.addEntries(from: mark)
    }
  }

  /// How far the stored times run ahead of the timeline, read from the first
  /// sound sample: an encoder's lead-in is stored but marked as not heard.
  static func soundShift(first sample: CMSampleBuffer, shownFrom: CMTime) -> CMTime {
    let trim = CMGetAttachment(
      sample, key: kCMSampleBufferAttachmentKey_TrimDurationAtStart, attachmentModeOut: nil)
    let lead = trim.map { CMTimeMakeFromDictionary(($0 as! CFDictionary)) } ?? .zero
    return CMSampleBufferGetPresentationTimeStamp(sample) + lead - shownFrom
  }

  static func moved(_ sample: CMSampleBuffer, earlierBy shift: CMTime) throws -> CMSampleBuffer {
    guard shift != .zero else { return sample }
    var timing = try sample.sampleTimingInfos()
    for index in timing.indices {
      timing[index].presentationTimeStamp = timing[index].presentationTimeStamp - shift
      if timing[index].decodeTimeStamp.isNumeric {
        timing[index].decodeTimeStamp = timing[index].decodeTimeStamp - shift
      }
    }
    return try CMSampleBuffer(copying: sample, withNewTiming: timing)
  }
}
