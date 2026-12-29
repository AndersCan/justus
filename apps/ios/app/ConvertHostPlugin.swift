import BareHost
import Foundation
import os

/// `justus.convert`: makes a JPEG of a photo the page cannot show.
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
  }

  func toJpeg(
    _ args: [String: Any], respond: @escaping (HostPluginRegistry.HostInvokeOutcome) -> Void
  ) {
    let answer = { (answer: Answer) in respond(.ok(["result": answer.rawValue])) }
    guard let path = args["path"] as? String, let out = args["out"] as? String,
      let paths = ConvertPaths(path: path, out: out, cache: cache)
    else { return answer(.cannot) }
    guard !busy, !convertsLater(memory: os_proc_available_memory()) else { return answer(.later) }
    busy = true
    let deadline = Date().addingTimeInterval(Self.timeout)
    // Without it an app that is left midway is suspended, may be ended, and looks crashed.
    let time = BackgroundTime(named: "make a JPEG") {}
    Task {
      let made = await Task.detached(priority: .utility) {
        Self.make(paths, deadline: deadline)
      }.value
      time.end()
      busy = false
      answer(made)
    }
  }

  private nonisolated static func make(_ paths: ConvertPaths, deadline: Date) -> Answer {
    do {
      try JpegConversion.make(from: paths.source, to: paths.out, deadline: deadline)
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
