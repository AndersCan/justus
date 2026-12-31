import SwiftUI

@main
struct JustusApp: App {
  @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate

  var body: some Scene {
    WindowGroup {
      ContentView(runtime: appDelegate.runtime, lock: appDelegate.lock)
        .onOpenURL { url in appDelegate.handOnJoin(url) }
        .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
          if let url = activity.webpageURL { appDelegate.handOnJoin(url) }
        }
    }
  }
}

@MainActor
final class AppDelegate: NSObject, UIApplicationDelegate {
  /// Owns the worklet/IPC lifecycle for the app's lifetime; terminated when the
  /// app closes (mirror of `MainActivity.onDestroy`).
  let runtime = BareRuntime()
  /// Covers the web view when the app lock is on and Justus was left for 30 s or more.
  let lock = AppLockController()
  /// The last join link handed on, for `isDuplicateJoinLink`. Never logged: it holds a secret.
  private var lastJoin: (link: String, at: TimeInterval)?

  func applicationWillTerminate(_ application: UIApplication) {
    runtime.terminate()
  }

  /// Both entry points (custom scheme and universal link) come through here.
  func handOnJoin(_ url: URL) {
    guard let link = justusJoinLink(url) else { return }
    let now = Date().timeIntervalSinceReferenceDate
    guard !isDuplicateJoinLink(link, last: lastJoin, now: now) else { return }
    lastJoin = (link, now)
    runtime.openInvite(link)
  }
}