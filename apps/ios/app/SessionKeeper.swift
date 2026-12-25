import BareHost
import WebKit

/// Keeps the page logged in. WebKit holds the session cookie only in its network process, and
/// iOS may end that process. The page has already used its one-time login code by then, so
/// without the cookie the backend refuses it until the app is restarted.
///
/// The copy stays in memory: the cookie is worth nothing once the worklet is gone.
/// WORKAROUND(ekrooh#577): the shared iOS host does not keep the session itself.
@MainActor
final class SessionKeeper {
  /// WebKit says nothing when its network process ends, so the cookie is looked at this often.
  private static let lookEvery: TimeInterval = 5

  private let store: WKHTTPCookieStore
  private let name: String
  private var remembered: HTTPCookie?
  private var looks: Timer?

  init(store: WKHTTPCookieStore, port: Int) {
    self.store = store
    self.name = sessionCookieName(port: port)
    looks = Timer.scheduledTimer(withTimeInterval: Self.lookEvery, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated { self?.check {} }
    }
  }

  deinit { looks?.invalidate() }

  /// Remembers the cookie, or puts it back when it is gone; then calls `done`.
  func check(done: @escaping @MainActor () -> Void) {
    store.getAllCookies { stored in
      MainActor.assumeIsolated {
        switch sessionCookieStep(name: self.name, stored: stored, remembered: self.remembered) {
        case .remember(let cookie):
          self.remembered = cookie
          done()
        case .putBack(let cookie):
          BareHostLogger.log("The page lost its session cookie; putting it back")
          self.store.setCookie(cookie) { MainActor.assumeIsolated { done() } }
        case .wait:
          done()
        }
      }
    }
  }
}
