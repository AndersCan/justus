import Foundation

/// What the WebView does with one navigation.
enum NavigationRuleResult: Equatable {
  case allow
  case cancel
  /// Cancel in the WebView and hand the URL to the system (browser or mail app).
  case openOutside
}

/// The loopback origin the WebView may show: host and port from the worklet handoff.
/// Mirrors Android's `BareWebViewClient.allowedOrigin`.
func navigationRule(
  url: URL?,
  isMainFrame: Bool,
  isNewWindow: Bool,
  isLinkTap: Bool,
  allowedHost: String?,
  allowedPort: Int?
) -> NavigationRuleResult {
  guard let url else { return .cancel }

  let scheme = url.scheme?.lowercased() ?? ""
  let components = URLComponents(url: url, resolvingAgainstBaseURL: false)
  let isOwnOrigin: Bool = {
    guard let allowedHost, let allowedPort, let host = components?.host else { return false }
    let port = components?.port ?? (scheme == "https" ? 443 : 80)
    return host == allowedHost && port == allowedPort
  }()

  // A sub-frame may show only the app's own origin; other frames are cancelled.
  if !isMainFrame && !isNewWindow { return isOwnOrigin ? .allow : .cancel }

  if scheme == "http" || scheme == "https" {
    if isMainFrame {
      return isOwnOrigin ? .allow : .openOutside
    }
    // New window (target=_blank): only a tap to another site leaves the app.
    return isLinkTap && !isOwnOrigin ? .openOutside : .cancel
  }

  if scheme == "mailto" {
    return isLinkTap ? .openOutside : .cancel
  }

  return .cancel
}
