import Foundation

/// The URL opens the join flow: `justus://join...`, or the web join page
/// `https://anderscan.github.io/justus/join` (with or without the trailing slash).
/// Returns the link unchanged, `#...` part included, or nil to refuse it.
func justusJoinLink(_ url: URL) -> String? {
  guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
  guard components.user == nil, components.password == nil, components.port == nil else { return nil }
  guard let scheme = components.scheme?.lowercased(), let host = components.host?.lowercased() else {
    return nil
  }

  switch scheme {
  case "justus":
    guard host == "join" else { return nil }
  case "https":
    guard host == "anderscan.github.io" else { return nil }
    let path = components.percentEncodedPath
    guard path == "/justus/join" || path == "/justus/join/" else { return nil }
  default:
    return nil
  }
  return url.absoluteString
}

/// True when `link` is the one handed on less than one second before `now`.
/// SwiftUI can deliver one tap to both `onOpenURL` and `onContinueUserActivity`.
func isDuplicateJoinLink(
  _ link: String,
  last: (link: String, at: TimeInterval)?,
  now: TimeInterval
) -> Bool {
  guard let last else { return false }
  return last.link == link && now - last.at < 1
}
