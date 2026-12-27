import Foundation

enum OriginalLimit: Equatable {
  case fits
  case tooLarge
  case noSpace

  static let maxBytes: Int64 = 100_000_000
  static let keepFree: Int64 = 64 * 1024 * 1024

  /// Counts the file against the free space even when it is only moved: adding it to the album
  /// writes it once more before the staged one goes. `free` is nil when the system does not say.
  static func check(bytes: Int64, free: Int64?) -> OriginalLimit {
    if bytes > maxBytes { return .tooLarge }
    guard let free else { return .fits }
    return free - bytes < keepFree ? .noSpace : .fits
  }
}
