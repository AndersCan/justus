import UIKit

/// Asks the system for time to finish after the app is left. When it runs out,
/// `onExpired` stops the work; the system ends the app if the time is not given back.
@MainActor
final class BackgroundTime {
  private var task = UIBackgroundTaskIdentifier.invalid

  init(named name: String, onExpired: @escaping () -> Void) {
    task = UIApplication.shared.beginBackgroundTask(withName: name) { [weak self] in
      onExpired()
      self?.end()
    }
  }

  func end() {
    guard task != .invalid else { return }
    UIApplication.shared.endBackgroundTask(task)
    task = .invalid
  }
}
