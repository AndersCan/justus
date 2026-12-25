import Foundation

/// Trades the one-time login code for the session cookie. `nil` when the backend refuses the code.
///
/// It waits as long as the backend needs. The code is used up as soon as the backend reads it, so
/// giving up on a slow answer loses the session and leaves a code that no longer works. There is
/// nothing to gain either: the page comes from the same backend.
func sessionCookie(origin: URL, code: String) async throws -> HTTPCookie? {
  let noLimit = TimeInterval(Int32.max)
  var request = URLRequest(url: origin.appendingPathComponent("login"), timeoutInterval: noLimit)
  request.httpMethod = "POST"
  request.httpBody = Data(code.utf8)
  let configuration = URLSessionConfiguration.ephemeral
  configuration.timeoutIntervalForRequest = noLimit
  // The backend is in this app: a proxy set on the phone must not see the code.
  configuration.connectionProxyDictionary = [:]
  let session = URLSession(configuration: configuration)
  defer { session.finishTasksAndInvalidate() }
  let (_, answer) = try await session.data(for: request)
  let headers = (answer as? HTTPURLResponse)?.allHeaderFields as? [String: String] ?? [:]
  return lastingSessionCookie(headers: headers, origin: origin, now: Date())
}
