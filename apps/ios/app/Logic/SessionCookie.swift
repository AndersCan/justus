import Foundation

/// The backend's cookie name is this and the port it listens on.
private let sessionCookiePrefix = "bare_session_"

/// Longer than an app stays in memory; the backend forgets the session when the app ends.
private let sessionCookieLifetime: TimeInterval = 365 * 24 * 60 * 60

/// The session cookie from the backend's answer to a login, with an end date.
func lastingSessionCookie(headers: [String: String], origin: URL, now: Date) -> HTTPCookie? {
  let sent = HTTPCookie.cookies(withResponseHeaderFields: headers, for: origin)
  guard var properties = sent.first(where: { $0.name.hasPrefix(sessionCookiePrefix) })?.properties else { return nil }
  properties[.discard] = nil
  properties[.expires] = now.addingTimeInterval(sessionCookieLifetime)
  return HTTPCookie(properties: properties)
}

/// The page gets the one-time login code only when the app itself has not logged in.
func pageBootstrap(code: String, appLoggedIn: Bool) -> [String: String] {
  appLoggedIn ? [:] : ["bootstrap": code]
}

/// Session cookies of earlier app starts. Each start has its own port and session.
func oldSessionCookies(stored: [HTTPCookie], current: HTTPCookie) -> [HTTPCookie] {
  stored.filter { $0.name.hasPrefix(sessionCookiePrefix) && $0.name != current.name }
}
