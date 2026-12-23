import Foundation

/// Creates `url` if it is missing and keeps it out of iCloud/iTunes backups.
/// Call it on every launch, and again whenever the directory is made anew:
/// the flag belongs to the directory itself. Throws when the flag cannot be set.
func ensureExcludedFromBackup(_ url: URL) throws {
  try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
  var excluded = URLResourceValues()
  excluded.isExcludedFromBackup = true
  var directory = url
  try directory.setResourceValues(excluded)
}
