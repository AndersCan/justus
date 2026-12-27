import Foundation

/// The files of one share, in the order the page gave them, or nil when the batch or a name is not one the
/// worklet gives, the list is empty or longer than 200, or a file is not there. Mirrors `SHARED_OUT_DIR` in
/// packages/core/src/share/events.ts.
func sharedOut(batch: String, names: [String], in cache: URL) -> [URL]? {
  guard batch.range(of: "\\A[a-z0-9-]{1,64}\\z", options: .regularExpression) != nil else { return nil }
  guard !names.isEmpty, names.count <= 200 else { return nil }
  let folder = cache.appendingPathComponent("shared-out", isDirectory: true)
    .appendingPathComponent(batch, isDirectory: true)
  var files: [URL] = []
  for name in names {
    guard name.range(of: "\\Ajustus-[a-z0-9-]+\\.[a-z0-9]+\\z", options: .regularExpression) != nil else {
      return nil
    }
    let file = folder.appendingPathComponent(name)
    guard FileManager.default.fileExists(atPath: file.path) else { return nil }
    files.append(file)
  }
  return files
}
