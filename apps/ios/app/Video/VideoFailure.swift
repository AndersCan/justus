import AVFoundation

/// Why a video could not be read or shrunk. The raw values are the codes the
/// web layer reads; `detail` goes to the log only and never names a file.
struct VideoFailure: Error {
  enum Code: String {
    case unreadable
    case notDownloaded = "not-downloaded"
    case noAccess = "no-access"
    case copyProtected = "copy-protected"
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
    let causes = causes(of: error)
    // Domain and number only: a description can hold a file name.
    let detail = causes.map { "\($0.domain) \($0.code)" }.joined(separator: " / ")
    if causes.contains(where: isOutOfSpace) { return VideoFailure(.noSpace, detail) }
    if causes.contains(where: isNotDownloaded) { return VideoFailure(.notDownloaded, detail) }
    if causes.contains(where: isWithoutAccess) { return VideoFailure(.noAccess, detail) }
    guard error.domain == AVFoundationErrorDomain, let code = AVError.Code(rawValue: error.code)
    else { return VideoFailure(fallback, detail) }
    switch code {
    case .diskFull:
      return VideoFailure(.noSpace, detail)
    case .operationInterrupted, .mediaServicesWereReset, .sessionWasInterrupted:
      return VideoFailure(.interrupted, detail)
    case .decoderNotFound, .decoderTemporarilyUnavailable:
      return VideoFailure(.unsupportedSource, detail)
    case .contentIsProtected:
      return VideoFailure(.copyProtected, detail)
    case .encoderNotFound, .encoderTemporarilyUnavailable:
      return VideoFailure(.cannotEncode, detail)
    case .fileFormatNotRecognized, .decodeFailed, .fileFailedToParse:
      return VideoFailure(.unreadable, detail)
    default:
      return VideoFailure(fallback, detail)
    }
  }

  /// The error, then what caused it, and so on. The photo picker wraps the
  /// photo library's own error several times.
  private static func causes(of error: NSError) -> [NSError] {
    var causes = [error]
    while causes.count < 8, let last = causes.last,
      let next = last.userInfo[NSUnderlyingErrorKey] as? NSError
    {
      causes.append(next)
    }
    return causes
  }

  /// The original is in iCloud only, and it did not come: 3164 and 3169 are
  /// the photo library's "network access required" and "network error".
  private static func isNotDownloaded(_ error: NSError) -> Bool {
    (error.domain == "PHPhotosErrorDomain" && [3164, 3169].contains(error.code))
      || error.domain == "CloudPhotoLibraryErrorDomain"
      || error.domain == NSURLErrorDomain
  }

  private static func isWithoutAccess(_ error: NSError) -> Bool {
    error.domain == NSCocoaErrorDomain && error.code == NSFileReadNoPermissionError
  }

  private static func isOutOfSpace(_ error: NSError) -> Bool {
    (error.domain == NSCocoaErrorDomain && error.code == NSFileWriteOutOfSpaceError)
      || (error.domain == NSPOSIXErrorDomain && error.code == Int(ENOSPC))
  }
}
