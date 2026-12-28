import Foundation

/// The file extension that fits the first bytes, never the name: `bin` for every format that is
/// stored and passed on but not opened. The first 4 KB are enough.
func photoExtension(_ head: Data) -> String {
  if head.starts(with: [0xFF, 0xD8, 0xFF]) { return "jpg" }
  if head.starts(with: [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) { return "png" }
  if head.has("RIFF", at: 0), head.has("WEBP", at: 8) { return "webp" }
  return isHeic(head) ? "heic" : "bin"
}

/// AVIF files use the same boxes and may name the same general brands, so only brands of
/// HEVC pictures count, and none of AV1.
private func isHeic(_ head: Data) -> Bool {
  guard head.has("ftyp", at: 4), let size = head.number(at: 0, size: 4) else { return false }
  let offsets = [8] + Array(stride(from: 16, to: min(size, head.count) - 3, by: 4))
  let named = { (brands: [String]) in
    offsets.contains { offset in brands.contains { head.has($0, at: offset) } }
  }
  let hevc = ["heic", "heix", "heim", "heis", "hevc", "hevx", "hevm", "hevs"]
  return named(hevc) && !named(["avif", "avis"])
}
