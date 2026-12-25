import BareHost
import WebKit

/// Logs in for the page and keeps it logged in. The one-time login code works once, so a page
/// that loses its session cookie is refused until the app is restarted.
///
/// WebKit holds a cookie without an end date only in its network process. iOS may end that
/// process, and nothing tells the app. So the cookie gets an end date: WebKit then has it on
/// disk too, and reads it back by itself. Writing it takes WebKit a second or two; the copy
/// here covers that on the next page load or return to the app.
///
/// A cookie left on disk is worth nothing once the worklet is gone.
/// WORKAROUND(ekrooh#577): the shared iOS host does not keep the session itself.
@MainActor
final class SessionKeeper {
  private let store: WKHTTPCookieStore
  private let cookie: HTTPCookie

  /// Uses up the login code. `nil` when the backend gave no session for it.
  init?(store: WKHTTPCookieStore, origin: URL, code: String) async {
    guard let cookie = await Self.logIn(origin: origin, code: code) else { return nil }
    self.store = store
    self.cookie = cookie
    // First: until WebKit's network process runs, it says that there are no cookies.
    await store.setCookie(cookie)
    for old in oldSessionCookies(stored: await store.allCookies(), current: cookie) {
      await store.deleteCookie(old)
    }
  }

  /// Gives WebKit the cookie, also when it still has it; then calls `done`.
  func putCookie(done: @escaping @MainActor () -> Void) {
    store.setCookie(cookie) { MainActor.assumeIsolated { done() } }
  }

  private static func logIn(origin: URL, code: String) async -> HTTPCookie? {
    var request = URLRequest(url: origin.appendingPathComponent("login"), timeoutInterval: 5)
    request.httpMethod = "POST"
    request.httpBody = Data(code.utf8)
    let configuration = URLSessionConfiguration.ephemeral
    // The backend is in this app: a proxy set on the phone must not see the code.
    configuration.connectionProxyDictionary = [:]
    let session = URLSession(configuration: configuration)
    defer { session.finishTasksAndInvalidate() }
    do {
      let (_, answer) = try await session.data(for: request)
      let headers = (answer as? HTTPURLResponse)?.allHeaderFields as? [String: String] ?? [:]
      return lastingSessionCookie(headers: headers, origin: origin, now: Date())
    } catch {
      BareHostLogger.log("Could not log in for the page: \(error.localizedDescription)")
      return nil
    }
  }
}
