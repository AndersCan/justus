import Foundation

/// One picked item after staging, in picked order.
enum StagedPick {
  /// A photo's `PickedMedia`; nil when it could not be prepared.
  case photo([String: Any]?)
  /// A photo that is kept as it is and is over the size limit.
  case tooLarge
  /// A photo that is kept as it is and leaves the phone too full.
  case noSpace
  /// A `PickedVideoItem`, one that could not be read included.
  case video([String: Any])
}

/// The `media.pickMedia` reply: items in picked order, each tagged with its kind.
enum PickedReply {
  static func make(_ picks: [StagedPick]) -> [String: Any] {
    var items: [[String: Any]] = []
    var skipped = 0
    var tooLarge = 0
    var noSpace = 0
    for pick in picks {
      switch pick {
      case .photo(let item?):
        items.append(tagged(item, kind: "photo"))
      case .photo(nil):
        skipped += 1
      case .tooLarge:
        tooLarge += 1
      case .noSpace:
        noSpace += 1
      case .video(let item):
        items.append(tagged(item, kind: "video"))
      }
    }
    var reply: [String: Any] = ["items": items]
    if skipped > 0 { reply["skipped"] = skipped }
    if tooLarge > 0 { reply["tooLarge"] = tooLarge }
    if noSpace > 0 { reply["noSpace"] = noSpace }
    return reply
  }

  private static func tagged(_ item: [String: Any], kind: String) -> [String: Any] {
    var out = item
    out["kind"] = kind
    return out
  }
}
