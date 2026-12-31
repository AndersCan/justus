import BareHost
import Foundation
import PhotosUI
import UIKit
import UniformTypeIdentifiers

/// Justus `vendor.media` host handlers (mirror of the ekrooh reference
/// `examples/ios-app/app/MediaHostPlugins.swift` and the Android host's
/// `registerMediaHostPlugins`): pick natively, then return a staged file
/// path the worklet imports or serves — no media bytes cross the wire.
/// Justus's web layer picks many at once with `media.pickMedia` (VideoHostPlugins.swift).
enum MediaHostPlugins {
  /// Where picks are staged. `BareRuntime` points it inside the
  /// worklet's cache dir, an allowed `photos.add` import root (#93/#97); the
  /// system temp dir is not one.
  static var stagingDir = URL(fileURLWithPath: NSTemporaryDirectory())

  /// Where picks that are kept byte for byte are staged, apart from the ones that are copied.
  static var originalsDir: URL { stagingDir.appendingPathComponent("originals", isDirectory: true) }

  /// Mirrors `MAX_PICK` in packages/core/src/media/events.ts.
  static let maxPick = 200

  static func register(_ registry: HostPluginRegistry) {
    registry.register(pluginId: "vendor.media", event: "media.pick") { args, _, respond in
      MediaHostPlugins.pick(kind: Self.kind(from: args), respond: respond)
    }
  }

  private static func kind(from args: [String: Any]?) -> String {
    (args?["kind"] as? String) ?? "image"
  }

  private static func pick(
    kind: String,
    respond: @escaping (HostPluginRegistry.HostInvokeOutcome) -> Void
  ) {
    Task { @MainActor in
      var config = PHPickerConfiguration(photoLibrary: .shared())
      config.filter = kind == "video" ? .videos : .images
      config.selectionLimit = 1
      let picker = PHPickerViewController(configuration: config)
      let controller = MediaPickerController(kind: kind, respond: respond)
      picker.delegate = controller
      guard let top = Self.topViewController() else {
        respond(
          .fail(code: ErrorCodes.hostError, message: "No view controller to present from")
        )
        return
      }
      Self.retain(controller)
      top.present(picker, animated: true)
    }
  }

  static func topViewController() -> UIViewController? {
    for case let scene as UIWindowScene in UIApplication.shared.connectedScenes
      where scene.activationState == .foregroundActive {
      var top = scene.windows.first { $0.isKeyWindow }?.rootViewController
      while let presented = top?.presentedViewController {
        top = presented
      }
      return top
    }
    return nil
  }

  private static var active = Set<MediaPickerController>()

  fileprivate static func retain(_ controller: MediaPickerController) {
    active.insert(controller)
  }

  fileprivate static func release(_ controller: MediaPickerController) {
    active.remove(controller)
  }
}

func registerMediaHostPlugins(_ registry: HostPluginRegistry) {
  MediaHostPlugins.register(registry)
}

/// Retains the respond closure until the native picker finishes, then
/// stages the result as a temp file and responds with its path. Kept strongly
/// referenced by `MediaHostPlugins.active` because UIKit delegates are weak.
private final class MediaPickerController: NSObject, PHPickerViewControllerDelegate {
  private let kind: String
  private let respond: (HostPluginRegistry.HostInvokeOutcome) -> Void

  init(
    kind: String,
    respond: @escaping (HostPluginRegistry.HostInvokeOutcome) -> Void
  ) {
    self.kind = kind
    self.respond = respond
  }

  private func abort(_ message: String) {
    respond(.fail(code: ErrorCodes.hostError, message: message))
    MediaHostPlugins.release(self)
  }

  private func finish(_ path: URL, name: String? = nil) {
    DispatchQueue.main.async {
      self.respond(.ok(PhotoStaging.plainItem(path, name: name)))
      MediaHostPlugins.release(self)
    }
  }

  private func stage(from source: URL) -> URL? {
    PhotoStaging.stage(
      source, fallbackExt: kind == "video" ? "mov" : "heic", in: MediaHostPlugins.stagingDir)
  }

  // MARK: - PHPickerViewControllerDelegate

  func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    picker.dismiss(animated: true)
    guard let result = results.first else {
      abort("No item selected")
      return
    }
    let type = kind == "video" ? UTType.movie.identifier : UTType.image.identifier
    result.itemProvider.loadFileRepresentation(forTypeIdentifier: type) {
      [weak self] url, error in
      guard let self else { return }
      guard let url, error == nil else {
        self.abort("Failed to load picked file: \(error?.localizedDescription ?? "unknown")")
        return
      }
      guard let dest = self.stage(from: url) else {
        self.abort("Failed to stage picked file")
        return
      }
      // Thread the picker's original display name through (#99) so the stored
      // photo keeps the user's file name instead of the temp staging name.
      self.finish(dest, name: result.itemProvider.suggestedName)
    }
  }
}