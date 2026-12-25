import BareHost
import Foundation
import Network

/// justus.network host: whether the phone pays for its connection by use (NWPath.isExpensive).
/// Mirrors NetworkHost.kt. The page is told only on a real change.
@MainActor
final class NetworkHostPlugin {
  nonisolated private let monitor = NWPathMonitor()
  private let emit: (String) -> Void
  private var reading: Bool?
  private var told = TellRule()
  private var waiting: [(Bool) -> Void] = []

  /// `emit` runs a script in the page.
  init(emit: @escaping (String) -> Void) {
    self.emit = emit
    monitor.pathUpdateHandler = { [weak self] path in
      let value = mobileDataReading(satisfied: path.status == .satisfied, expensive: path.isExpensive)
      Task { @MainActor in self?.apply(value) }
    }
    monitor.start(queue: .main)
  }

  deinit {
    monitor.cancel()
  }

  /// Answers `network.read`: at once when known, else after the first update, at most 2 s.
  func read(_ respond: @escaping (Bool) -> Void) {
    if let reading {
      told.answered(reading)
      respond(reading)
      return
    }
    waiting.append(respond)
    Task { [weak self] in
      try? await Task.sleep(nanoseconds: 2_000_000_000)
      self?.expire()
    }
  }

  private func expire() {
    answerWaiting(mobileDataAnswer(reading: nil))
  }

  private func apply(_ value: Bool?) {
    if let value { reading = value }
    guard let reading else { return }
    answerWaiting(reading)
    if told.changed(reading) {
      emit(
        "window.dispatchEvent(new CustomEvent('justus:networkChanged',{detail:{mobileData:\(reading)}}))"
      )
    }
  }

  /// Answers the readers still waiting; the page then knows that value.
  private func answerWaiting(_ value: Bool) {
    guard waiting.isEmpty == false else { return }
    let all = waiting
    waiting = []
    told.answered(value)
    for respond in all { respond(value) }
  }
}

/// justus.network host handler: `network.read` answers {"mobileData": Bool}.
func registerNetworkHostPlugins(_ registry: HostPluginRegistry, host: NetworkHostPlugin) {
  registry.register(pluginId: "justus.network", event: "network.read") { _, _, respond in
    Task { @MainActor in
      host.read { mobileData in respond(.ok(["mobileData": mobileData])) }
    }
  }
}
