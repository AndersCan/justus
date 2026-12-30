import Photos

/// Why files could not be added to Photos.
enum SaveFailure: Error, Equatable {
  case notAllowed
  case noSpace
  case wrongType
  /// The text goes to the log and never names a file.
  case other(String)

  /// The codes in packages/core/src/share/events.ts, or nil when the failure has none of its own.
  var code: String? {
    switch self {
    case .notAllowed: return "SAVE_NOT_ALLOWED"
    case .noSpace: return "SAVE_NO_SPACE"
    case .wrongType: return "SAVE_WRONG_TYPE"
    case .other: return nil
    }
  }

  var message: String {
    switch self {
    case .notAllowed: return "Justus may not add to Photos"
    case .noSpace: return "Not enough free space"
    case .wrongType: return "Photos takes none of the files"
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

struct FileForPhotos: Equatable {
  let url: URL
  let type: PHAssetResourceType
}

/// The files that Photos takes, and how it is told to add each: from the ending the worklet gave it, which follows
/// its bytes. The others are left out. Throws when that leaves none.
func filesForPhotos(_ files: [URL]) throws -> [FileForPhotos] {
  let taken = files.compactMap { url in
    resourceType(of: url).map { FileForPhotos(url: url, type: $0) }
  }
  if taken.isEmpty { throw SaveFailure.wrongType }
  return taken
}

private func resourceType(of file: URL) -> PHAssetResourceType? {
  switch file.pathExtension {
  case "jpg", "jpeg", "png", "gif", "webp", "heic", "avif", "dng": return .photo
  case "mp4": return .video
  default: return nil
  }
}
