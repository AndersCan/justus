import Foundation

/// Room for the largest photo that is made into a JPEG, as pixels, and for the JPEG itself.
private let neededMemory = 300_000_000

/// Whether making a JPEG has to wait. `battery` is 0 to 1, below 0 when the system does not know.
/// `memory` is what the app may still use, 0 when the system does not say.
func convertsLater(saving: Bool, battery: Float, charging: Bool, inFront: Bool, memory: Int) -> Bool
{
  if saving || !inFront { return true }
  if memory > 0 && memory < neededMemory { return true }
  return battery >= 0 && battery < 0.2 && !charging
}

struct ConvertPaths: Equatable {
  let source: URL
  let out: URL

  /// Nil unless both are absolute and inside `cache` with every link followed.
  init?(path: String, out: String, cache: URL) {
    guard let source = Self.inside(cache, path), let out = Self.inside(cache, out), source != out,
      // Whatever is at `out` is removed first; a folder there is a mistake.
      (try? out.resourceValues(forKeys: [.isDirectoryKey]))?.isDirectory != true
    else { return nil }
    self.source = source
    self.out = out
  }

  private static func inside(_ cache: URL, _ path: String) -> URL? {
    guard path.hasPrefix("/"), !path.hasSuffix("/") else { return nil }
    let file = URL(fileURLWithPath: path)
    guard !path.split(separator: "/").contains(where: { $0 == ".." || $0 == "." }) else {
      return nil
    }
    let real = file.resolvingSymlinksInPath()
    // A file that is not there yet leaves the links in front of it unresolved.
    let folder = file.deletingLastPathComponent().resolvingSymlinksInPath()
    let root = cache.resolvingSymlinksInPath().path + "/"
    guard real.path.hasPrefix(root), (folder.path + "/").hasPrefix(root) else { return nil }
    return folder.appendingPathComponent(file.lastPathComponent)
  }
}
