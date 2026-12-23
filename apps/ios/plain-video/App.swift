import UIKit
import WebKit

// One-off control: a web view with nothing else in the app.
@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
  var window: UIWindow?

  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    let settings = WKWebViewConfiguration()
    settings.allowsInlineMediaPlayback = true
    settings.mediaTypesRequiringUserActionForPlayback = []
    let page = WKWebView(frame: UIScreen.main.bounds, configuration: settings)
    let host = UIViewController()
    host.view = page
    window = UIWindow(frame: UIScreen.main.bounds)
    window?.rootViewController = host
    window?.makeKeyAndVisible()
    page.load(URLRequest(url: URL(string: "http://127.0.0.1:8123/")!))
    return true
  }
}
