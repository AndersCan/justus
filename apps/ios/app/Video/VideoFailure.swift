import AVFoundation

/// Why a video could not be read or shrunk. The raw values are the codes the
/// web layer reads; `detail` goes to the log only and never names a file.
struct VideoFailure: Error {
  enum Code: String {
    case unreadable
    case unsupportedSource = "unsupported-source"
    case cannotEncode = "cannot-encode"
    case cannotConvertHdr = "cannot-convert-hdr"
    case soundWouldBeLost = "sound-would-be-lost"
    case noSpace = "no-space"
    case interrupted
    case cancelled
    case busy
    case failed
  }

  let code: Code
  let detail: String

  init(_ code: Code, _ detail: String = "") {
    self.code = code
    self.detail = detail
  }

  /// Reads the cause out of a system error. `fallback` is used when the error
  /// does not name one we know.
  static func from(_ error: Error?, fallback: Code) -> VideoFailure {
    if let known = error as? VideoFailure { return known }
    guard let error = error as NSError? else { return VideoFailure(fallback, "no error given") }
    let underlying = error.userInfo[NSUnderlyingErrorKey] as? NSError
    // Domain and number only: a description can hold a file name.
    let detail = [error, underlying].compactMap { $0 }
      .map { "\($0.domain) \($0.code)" }.joined(separator: " / ")
    if isOutOfSpace(error) || underlying.map(isOutOfSpace) == true {
      return VideoFailure(.noSpace, detail)
    }
    guard error.domain == AVFoundationErrorDomain, let code = AVError.Code(rawValue: error.code)
    else { return VideoFailure(fallback, detail) }
    switch code {
    case .diskFull:
      return VideoFailure(.noSpace, detail)
    case .operationInterrupted, .mediaServicesWereReset, .sessionWasInterrupted:
      return VideoFailure(.interrupted, detail)
    case .decoderNotFound, .decoderTemporarilyUnavailable, .contentIsProtected:
      return VideoFailure(.unsupportedSource, detail)
    case .encoderNotFound, .encoderTemporarilyUnavailable:
      return VideoFailure(.cannotEncode, detail)
    case .fileFormatNotRecognized, .decodeFailed, .fileFailedToParse:
      return VideoFailure(.unreadable, detail)
    default:
      return VideoFailure(fallback, detail)
    }
  }

  private static func isOutOfSpace(_ error: NSError) -> Bool {
    (error.domain == NSCocoaErrorDomain && error.code == NSFileWriteOutOfSpaceError)
      || (error.domain == NSPOSIXErrorDomain && error.code == Int(ENOSPC))
  }
}
