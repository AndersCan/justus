import CryptoKit
import Foundation

/// The files of picked videos: one folder for each id, holding the source, the
/// shrunk copy and its poster. Lives in app storage, outside the system temp
/// folder (which the system may empty) and outside backups.
struct VideoStore {
  let root: URL

  /// Removes what an earlier run left behind and starts empty.
  static func fresh(at root: URL) throws -> VideoStore {
    let files = FileManager.default
    if files.fileExists(atPath: root.path) { try files.removeItem(at: root) }
    try files.createDirectory(at: root, withIntermediateDirectories: true)
    var excluded = URLResourceValues()
    excluded.isExcludedFromBackup = true
    var folder = root
    try folder.setResourceValues(excluded)
    return VideoStore(root: root)
  }

  /// The videos that have files here.
  var ids: [String] {
    (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? []
  }

  /// Nil unless `id` is one we could have made, so it can never name another folder.
  func folder(for id: String) -> URL? {
    guard let uuid = UUID(uuidString: id) else { return nil }
    return root.appendingPathComponent(uuid.uuidString, isDirectory: true)
  }

  func source(for id: String) -> URL? {
    guard let folder = folder(for: id) else { return nil }
    let names = (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []
    return names.first { $0.hasPrefix("source.") }.map { folder.appendingPathComponent($0) }
  }

  /// Takes over a file the picker hands out. The picker deletes its own copy
  /// when its callback returns, so moving it avoids holding the video twice.
  func stage(_ picked: URL, id: String) throws -> URL {
    guard let folder = folder(for: id) else { throw VideoFailure(.failed, "bad id") }
    let files = FileManager.default
    let ext = picked.pathExtension.isEmpty ? "mov" : picked.pathExtension
    let staged = folder.appendingPathComponent("source.\(ext)")
    do {
      try files.createDirectory(at: folder, withIntermediateDirectories: true)
      if (try? files.moveItem(at: picked, to: staged)) != nil { return staged }
      try Self.requireSpace(Self.size(of: picked), at: root)
      try files.copyItem(at: picked, to: staged)
      return staged
    } catch {
      release(id)
      throw VideoFailure.from(error, fallback: .unreadable)
    }
  }

  /// Removes everything but the source, so the video can be shrunk again.
  func removeOutput(_ id: String) {
    guard let folder = folder(for: id) else { return }
    let files = FileManager.default
    for name in (try? files.contentsOfDirectory(atPath: folder.path)) ?? []
    where !name.hasPrefix("source.") {
      try? files.removeItem(at: folder.appendingPathComponent(name))
    }
  }

  func release(_ id: String) {
    guard let folder = folder(for: id) else { return }
    try? FileManager.default.removeItem(at: folder)
  }

  static func size(of file: URL) -> Int64 {
    let attributes = try? FileManager.default.attributesOfItem(atPath: file.path)
    return (attributes?[.size] as? NSNumber)?.int64Value ?? 0
  }

  /// Leaves 50 MB for the rest of the app. When the system does not say how
  /// much is free, the work goes on and a full disk is reported by the write.
  static func requireSpace(_ bytes: Int64, at folder: URL) throws {
    guard let free = freeSpace(at: folder) else { return }
    guard free >= bytes + 50_000_000 else { throw VideoFailure(.noSpace, "needs \(bytes)") }
  }

  /// Nil when the system does not say.
  static func freeSpace(at folder: URL) -> Int64? {
    // A URL remembers the values it has read, so the one handed in may hold an old number.
    let fresh = URL(fileURLWithPath: folder.path)
    let values = try? fresh.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
    guard let free = values?.volumeAvailableCapacityForImportantUsage, free > 0 else { return nil }
    return free
  }

  /// Whether the file ends inside a box that holds the video. The index in
  /// front may still promise the whole length, and a reader then stops early
  /// without an error. Only box headers are read.
  static func isCutOff(_ file: URL) throws -> Bool {
    let handle = try FileHandle(forReadingFrom: file)
    defer { try? handle.close() }
    let size = UInt64(max(0, self.size(of: file)))
    var at: UInt64 = 0
    while size >= at + 8 {
      try handle.seek(toOffset: at)
      guard let head = try handle.read(upToCount: 16), head.count >= 8 else { return false }
      let bytes = [UInt8](head)
      func number(_ range: Range<Int>) -> UInt64 { bytes[range].reduce(0) { $0 << 8 | UInt64($1) } }
      var length = number(0..<4)
      // Zero: the box runs to the end of the file. One: a longer size follows the name.
      if length == 0 { return false }
      if length == 1 {
        length = bytes.count == 16 ? number(8..<16) : .max
      }
      guard length >= 8 else { return false }
      if length > size - at {
        return ["moov", "mdat", "moof"].contains(String(decoding: bytes[4..<8], as: UTF8.self))
      }
      at += length
    }
    return false
  }

  /// Read in pieces: a source can be several GB.
  static func sha256(of file: URL) throws -> String {
    let handle = try FileHandle(forReadingFrom: file)
    defer { try? handle.close() }
    var hash = SHA256()
    var more = true
    while more {
      more = try autoreleasepool {
        guard let piece = try handle.read(upToCount: 1 << 20), !piece.isEmpty else { return false }
        hash.update(data: piece)
        return true
      }
    }
    return hash.finalize().map { String(format: "%02x", $0) }.joined()
  }
}
