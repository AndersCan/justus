import Network
import XCTest

final class SessionLoginTests: XCTestCase {
  func testWaitsForASlowAnswer() async throws {
    let backend = try SlowBackend(
      answer: "HTTP/1.1 204 No Content\r\nSet-Cookie: bare_session_1=a1; HttpOnly; Path=/\r\n\r\n",
      after: 6
    )
    let origin = try await backend.start()
    let cookie = try await sessionCookie(origin: origin, code: "c1")
    XCTAssertEqual(cookie?.value, "a1")
  }

  func testNoSessionForAUsedCode() async throws {
    let backend = try SlowBackend(
      answer: "HTTP/1.1 409 Conflict\r\nContent-Length: 0\r\n\r\n",
      after: 0
    )
    let origin = try await backend.start()
    let cookie = try await sessionCookie(origin: origin, code: "c1")
    XCTAssertNil(cookie)
  }
}

/// A server on this device that gives every request the same answer, `after` seconds later.
private final class SlowBackend {
  private let listener: NWListener
  private let queue = DispatchQueue(label: "slow-backend")

  init(answer: String, after: TimeInterval) throws {
    listener = try NWListener(using: .tcp, on: .any)
    listener.newConnectionHandler = { [queue] connection in
      connection.start(queue: queue)
      connection.receive(minimumIncompleteLength: 1, maximumLength: 4096) { _, _, _, _ in
        queue.asyncAfter(deadline: .now() + after) {
          connection.send(content: Data(answer.utf8), completion: .idempotent)
        }
      }
    }
  }

  deinit {
    listener.cancel()
  }

  func start() async throws -> URL {
    let port: UInt16 = try await withCheckedThrowingContinuation { ready in
      listener.stateUpdateHandler = { [listener] state in
        switch state {
        case .ready:
          listener.stateUpdateHandler = nil
          ready.resume(returning: listener.port?.rawValue ?? 0)
        case .failed(let error):
          listener.stateUpdateHandler = nil
          ready.resume(throwing: error)
        default:
          break
        }
      }
      listener.start(queue: queue)
    }
    return try XCTUnwrap(URL(string: "http://127.0.0.1:\(port)"))
  }
}
