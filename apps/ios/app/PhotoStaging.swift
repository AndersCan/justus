import Foundation
import UniformTypeIdentifiers

/// Photos from the picker, staged as files and made into the items an album
/// gets. The camera's photo becomes the same kind of item.
enum PhotoStaging {
  /// One `PickedMedia` per provider, in order; nil where the photo could not be
  /// loaded or ImageIO cannot read it. Loads run in parallel. The copies are made
  /// one at a time off the main thread: each decode holds a full-size bitmap.
  static func prepare(_ providers: [NSItemProvider], stagingDir: URL) async -> [[String: Any]?] {
    var loaded = [URL?](repeating: nil, count: providers.count)
    await withTaskGroup(of: (Int, URL?).self) { group in
      for (index, provider) in providers.enumerated() {
        group.addTask { (index, await PhotoStaging.load(provider, into: stagingDir)) }
      }
      for await (index, url) in group { loaded[index] = url }
    }
    var items: [[String: Any]?] = []
    for (index, provider) in providers.enumerated() {
      items.append(
        await PhotoStaging.made(loaded[index], name: provider.suggestedName, in: stagingDir))
    }
    return items
  }

  /// The item with copies: `path` is the display copy, with `thumb`, the staged
  /// `original` (never shared) and `takenAt`. Nil when ImageIO can't read the
  /// photo; its original is deleted, so it never reaches the album.
  static func item(_ staged: URL, name: String?, in stagingDir: URL) -> [String: Any]? {
    var item = plainItem(staged, name: name)
    guard let made = SharedCopies.make(from: staged, in: stagingDir) else {
      try? FileManager.default.removeItem(at: staged)
      return nil
    }
    item["path"] = made.display.path
    item["thumb"] = made.thumb.path
    item["original"] = staged.path
    if let takenAt = made.takenAt { item["takenAt"] = takenAt }
    return item
  }

  /// The item without copies: the staged file itself.
  static func plainItem(_ staged: URL, name: String?) -> [String: Any] {
    var item: [String: Any] = ["path": staged.path]
    if let name, !name.isEmpty { item["name"] = name }
    return item
  }

  /// Copies a staged file into `dir` under `media-<uuid>.<ext>`. The picker's URL
  /// is only valid inside its callback, so this runs there.
  static func stage(_ source: URL, fallbackExt: String, in dir: URL) -> URL? {
    let ext = source.pathExtension.isEmpty ? fallbackExt : source.pathExtension
    let dest = dir.appendingPathComponent("media-\(UUID().uuidString).\(ext)")
    do {
      try FileManager.default.copyItem(at: source, to: dest)
      return dest
    } catch {
      return nil
    }
  }

  private static func load(_ provider: NSItemProvider, into dir: URL) async -> URL? {
    await withCheckedContinuation { (done: CheckedContinuation<URL?, Never>) in
      provider.loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { url, _ in
        guard let url else {
          done.resume(returning: nil)
          return
        }
        done.resume(returning: PhotoStaging.stage(url, fallbackExt: "heic", in: dir))
      }
    }
  }

  private static func made(_ staged: URL?, name: String?, in dir: URL) async -> [String: Any]? {
    guard let staged else { return nil }
    return await withCheckedContinuation { (done: CheckedContinuation<[String: Any]?, Never>) in
      DispatchQueue.global(qos: .userInitiated).async {
        done.resume(returning: PhotoStaging.item(staged, name: name, in: dir))
      }
    }
  }
}
