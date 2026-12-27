import BareHost
import Foundation
import UIKit

/// `justus.convert`: makes a JPEG of a photo the asking phone cannot open.
@MainActor
final class ConvertHost {
  private enum Answer: String {
    case made
    case cannot
    case later
  }

  private let cache: URL
  private var busy = false

  init(cache: URL) {
    self.cache = cache
    UIDevice.current.isBatteryMonitoringEnabled = true
  }

  func toJpeg(
    _ args: [String: Any], respond: @escaping (HostPluginRegistry.HostInvokeOutcome) -> Void
  ) {
    let answer = { (answer: Answer) in respond(.ok(["result": answer.rawValue])) }
    guard let path = args["path"] as? String, let out = args["out"] as? String,
      let paths = ConvertPaths(path: path, out: out, cache: cache)
    else { return answer(.cannot) }
    guard !busy, !Self.waits() else { return answer(.later) }
    busy = true
    let hdr = args["hdr"] as? Bool ?? false
    Task {
      let made = await Task.detached(priority: .utility) { Self.make(paths, hdr: hdr) }.value
      busy = false
      answer(made ? .made : .cannot)
    }
  }

  private static func waits() -> Bool {
    let device = UIDevice.current
    let inFront = UIApplication.shared.connectedScenes.contains {
      $0.activationState == .foregroundActive || $0.activationState == .foregroundInactive
    }
    return convertsLater(
      saving: ProcessInfo.processInfo.isLowPowerModeEnabled, battery: device.batteryLevel,
      charging: device.batteryState == .charging || device.batteryState == .full,
      inFront: inFront)
  }

  private nonisolated static func make(_ paths: ConvertPaths, hdr: Bool) -> Bool {
    do {
      try JpegConversion.make(from: paths.source, to: paths.out, hdr: hdr)
      return true
    } catch let refusal as JpegConversion.Refusal {
      BareHostLogger.log("Photo not converted: \(refusal)")
    } catch {
      // Domain and number only: a description can hold a file name.
      let error = error as NSError
      BareHostLogger.log("Photo not converted: \(error.domain) \(error.code)")
    }
    return false
  }
}

func registerConvertHostPlugin(_ registry: HostPluginRegistry, host: ConvertHost) {
  registry.register(pluginId: "justus.convert", event: "convert.toJpeg", timeout: 120) {
    args, _, respond in
    Task { @MainActor in host.toJpeg(args ?? [:], respond: respond) }
  }
}
