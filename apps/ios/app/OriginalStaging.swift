import Foundation
import UniformTypeIdentifiers

/// Picked photos kept byte for byte, for an album that stores originals.
enum OriginalStaging {
  /// One entry for each provider, in order. The folder is made anew when it is missing, so it is
  /// kept out of backups each time.
  static func prepare(_ providers: [NSItemProvider], in dir: URL) async -> [StagedPick] {
    do {
      try ensureExcludedFromBackup(dir)
    } catch {
      return providers.map { _ in .photo(nil) }
    }
    var taken = [Taken](repeating: .failed, count: providers.count)
    await withTaskGroup(of: (Int, Taken).self) { group in
      for (index, provider) in providers.enumerated() {
        group.addTask { (index, await load(provider, into: dir)) }
      }
      for await (index, one) in group { taken[index] = one }
    }
    var picks: [StagedPick] = []
    // One at a time: each grid picture is made from a full-size bitmap.
    for (provider, one) in zip(providers, taken) {
      picks.append(await pick(one, name: provider.suggestedName))
    }
    return picks
  }

  enum Taken: Equatable {
    case file(URL)
    case tooLarge
    case noSpace
    case failed
  }

  /// Moves the system's copy into `dir`, or copies it when it cannot be moved. The system deletes
  /// its copy when the picker's callback returns, so this runs there.
  static func take(_ picked: URL, into dir: URL, free: Int64?) -> Taken {
    switch OriginalLimit.check(bytes: VideoStore.size(of: picked), free: free) {
    case .tooLarge: return .tooLarge
    case .noSpace: return .noSpace
    case .fits: break
    }
    let files = FileManager.default
    var staged: URL?
    do {
      let handle = try FileHandle(forReadingFrom: picked)
      defer { try? handle.close() }
      let ext = photoExtension(try handle.read(upToCount: 4096) ?? Data())
      let dest = dir.appendingPathComponent("\(UUID().uuidString).\(ext)")
      staged = dest
      if (try? files.moveItem(at: picked, to: dest)) == nil {
        try files.copyItem(at: picked, to: dest)
      }
      return .file(dest)
    } catch {
      if let staged { try? files.removeItem(at: staged) }
      return failed(error)
    }
  }

  /// The photo's item. A photo this phone cannot open is kept too, without a `thumb`.
  static func item(_ staged: URL, name: String?) -> [String: Any] {
    var item = PhotoStaging.plainItem(staged, name: name)
    item["untouched"] = true
    let seen = SharedCopies.thumb(of: staged, in: staged.deletingLastPathComponent())
    if let thumb = seen.thumb { item["thumb"] = thumb.path }
    if let takenAt = seen.takenAt { item["takenAt"] = takenAt }
    return item
  }

  private static func load(_ provider: NSItemProvider, into dir: URL) async -> Taken {
    await withCheckedContinuation { (done: CheckedContinuation<Taken, Never>) in
      provider.loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { url, error in
        guard let url else { return done.resume(returning: failed(error)) }
        done.resume(returning: take(url, into: dir, free: VideoStore.freeSpace(at: dir)))
      }
    }
  }

  private static func failed(_ error: Error?) -> Taken {
    VideoFailure.from(error, fallback: .unreadable).code == .noSpace ? .noSpace : .failed
  }

  private static func pick(_ taken: Taken, name: String?) async -> StagedPick {
    switch taken {
    case .tooLarge: return .tooLarge
    case .noSpace: return .noSpace
    case .failed: return .photo(nil)
    case .file(let staged):
      return await withCheckedContinuation { (done: CheckedContinuation<StagedPick, Never>) in
        DispatchQueue.global(qos: .userInitiated).async {
          done.resume(returning: .photo(autoreleasepool { item(staged, name: name) }))
        }
      }
    }
  }
}
