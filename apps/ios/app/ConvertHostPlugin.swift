import BareHost
import Foundation
import UIKit
import os

/// `justus.convert`: makes a JPEG of a photo the asking phone cannot open.
@MainActor
final class ConvertHost {
  private enum Answer: String {
    case made
    case cannot
    case later
  }

  /// How long the caller waits for an answer.
  nonisolated static let timeout: TimeInterval = 120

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
    let deadline = Date().addingTimeInterval(Self.timeout)
    // Without it an app that is left midway is suspended, may be ended, and looks crashed.
    let time = BackgroundTime(named: "make a JPEG") {}
    Task {
      let made = await Task.detached(priority: .utility) {
        Self.make(paths, hdr: hdr, deadline: deadline)
      }.value
      time.end()
      busy = false
      answer(made)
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
      inFront: inFront, memory: os_proc_available_memory())
  }

  private nonisolated static func make(
    _ paths: ConvertPaths, hdr: Bool, deadline: Date
  ) -> Answer {
    do {
      try JpegConversion.make(from: paths.source, to: paths.out, hdr: hdr, deadline: deadline)
      return .made
    } catch let refusal as JpegConversion.Refusal {
      BareHostLogger.log("Photo not converted: \(refusal)")
      return JpegConversion.isPassing(refusal) ? .later : .cannot
    } catch {
      let isPassing = JpegConversion.isPassing(error)
      // Domain and number only: a description can hold a file name.
      let error = error as NSError
      BareHostLogger.log("Photo not converted: \(error.domain) \(error.code)")
      return isPassing ? .later : .cannot
    }
  }
}

func registerConvertHostPlugin(_ registry: HostPluginRegistry, host: ConvertHost) {
  registry.register(
    pluginId: "justus.convert", event: "convert.toJpeg", timeout: ConvertHost.timeout
  ) { args, _, respond in
    Task { @MainActor in host.toJpeg(args ?? [:], respond: respond) }
  }
}
