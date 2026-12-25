import Foundation

/// What to do about the page's session cookie after a look at the cookie store.
enum SessionCookieStep: Equatable {
  /// The store has it: remember this copy.
  case remember(HTTPCookie)
  /// The store lost it: put the remembered copy back.
  case putBack(HTTPCookie)
  /// The page has not logged in yet.
  case wait
}

/// The backend's cookie name for the port it listens on.
func sessionCookieName(port: Int) -> String { "bare_session_\(port)" }

func sessionCookieStep(name: String, stored: [HTTPCookie], remembered: HTTPCookie?) -> SessionCookieStep {
  if let found = stored.first(where: { $0.name == name }) { return .remember(found) }
  if let remembered { return .putBack(remembered) }
  return .wait
}
