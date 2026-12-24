import Foundation

/// The text file with the logs that the page asked for, or nil when the name is not one the worklet
/// gives or the file is not there. Mirrors `SAVED_LOGS_DIR` in apps/backend/src/log-collector.ts.
func savedLogs(named name: String, in cache: URL) -> URL? {
  guard name.range(of: "^justus-logs-[0-9-]+\\.txt$", options: .regularExpression) != nil else {
    return nil
  }
  let file = cache.appendingPathComponent("saved-logs", isDirectory: true)
    .appendingPathComponent(name)
  return FileManager.default.fileExists(atPath: file.path) ? file : nil
}
