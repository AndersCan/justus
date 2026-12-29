import Photos

/// Why files could not be added to Photos.
enum SaveFailure: Error, Equatable {
  case notAllowed
  case noSpace
  /// The text goes to the log and never names a file.
  case other(String)

  /// The codes in packages/core/src/share/events.ts, or nil when the failure has none of its own.
  var code: String? {
    switch self {
    case .notAllowed: return "SAVE_NOT_ALLOWED"
    case .noSpace: return "SAVE_NO_SPACE"
    case .other: return nil
    }
  }

  var message: String {
    switch self {
    case .notAllowed: return "Justus may not add to Photos"
    case .noSpace: return "Not enough free space"
    case .other(let text): return text
    }
  }

  static func from(_ error: Error) -> SaveFailure {
    if let known = error as? SaveFailure { return known }
    switch (error as? PHPhotosError)?.code {
    case .accessUserDenied, .accessRestricted: return .notAllowed
    case .notEnoughSpace: return .noSpace
    default: break
    }
    // Finds a full disk below another error too.
    let cause = VideoFailure.from(error, fallback: .failed)
    return cause.code == .noSpace ? .noSpace : .other("Photos did not add the files: \(cause.detail)")
  }
}

/// How Photos is told to add each file, from the ending the worklet gave it, which follows its bytes.
/// Throws when Photos does not take one of them.
func savedResourceTypes(_ files: [URL]) throws -> [PHAssetResourceType] {
  try files.map { file in
    switch file.pathExtension {
    case "jpg", "jpeg", "png", "gif", "webp", "heic": return .photo
    case "mp4": return .video
    default: throw SaveFailure.other("Photos does not take a .\(file.pathExtension) file")
    }
  }
}
