import BareHost
import Foundation
import PhotosUI
import UIKit
import UniformTypeIdentifiers

/// The video calls of the `justus.media` plugin: pick, shrink, cancel, release.
/// The host probes and obeys; which size and rate to use is decided by the web layer.
///
/// The bridge has no push from the host, so progress goes to the page as a
/// `justus:videoProgress` event with `{id, percent}`.
@MainActor
final class VideoHost {
  private struct Running {
    let id: String
    let job: VideoShrinkJob
    /// Answers the page's last call for this video.
    var respond: (HostPluginRegistry.HostInvokeOutcome) -> Void
    /// Called once the job has ended and its files are settled.
    var waiting: [() -> Void] = []
  }

  private let store: VideoStore
  private let emit: (String) -> Void
  private var running: Running?
  private var picker: SystemPicker?

  /// `emit` runs a script in the page.
  init(store: VideoStore, emit: @escaping (String) -> Void) {
    self.store = store
    self.emit = emit
    NotificationCenter.default.addObserver(
      forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main
    ) { [weak self] _ in
      MainActor.assumeIsolated { self?.running?.job.noteBackground() }
    }
  }

  func pick(limit: Int, respond: @escaping (HostPluginRegistry.HostInvokeOutcome) -> Void) {
    present(.videos, limit: limit, respond: respond) { providers in
      var items: [[String: Any]] = []
      // One at a time: each may be several GB and is checked against the space left.
      for provider in providers { items.append(await self.stage(provider)) }
      return ["items": items]
    }
  }

  /// Photos and videos from one picker, in picked order.
  func pickMedia(
    limit: Int, photosOnly: Bool, respond: @escaping (HostPluginRegistry.HostInvokeOutcome) -> Void
  ) {
    let filter: PHPickerFilter = photosOnly ? .images : .any(of: [.images, .videos])
    present(filter, limit: limit, respond: respond) { providers in
      // A Live Photo also carries a movie, so the picture is asked for first.
      let isPhoto = providers.map { $0.hasItemConformingToTypeIdentifier(UTType.image.identifier) }
      let photoProviders = zip(providers, isPhoto).filter { $0.1 }.map { $0.0 }
      var photos = await PhotoStaging.prepare(
        photoProviders, stagingDir: MediaHostPlugins.stagingDir
      ).makeIterator()
      var picks: [StagedPick] = []
      for (provider, isPhoto) in zip(providers, isPhoto) {
        if isPhoto {
          picks.append(.photo(photos.next() ?? nil))
        } else {
          picks.append(.video(await self.stage(provider)))
        }
      }
      return PickedReply.make(picks)
    }
  }

  private func present(
    _ filter: PHPickerFilter, limit: Int,
    respond: @escaping (HostPluginRegistry.HostInvokeOutcome) -> Void,
    prepare: @escaping @MainActor ([NSItemProvider]) async -> [String: Any]
  ) {
    // A view on its way out presents nothing, and the picker would never answer.
    guard picker == nil, let top = MediaHostPlugins.topViewController(), !top.isBeingDismissed
    else {
      respond(.fail(code: ErrorCodes.hostError, message: "Cannot show the picker now"))
      return
    }
    // No photo library is named, so the system asks for no permission.
    var config = PHPickerConfiguration()
    config.filter = filter
    config.selectionLimit = limit
    config.selection = .ordered
    // The file as it is: otherwise the system may convert it first.
    config.preferredAssetRepresentationMode = .current
    let controller = PHPickerViewController(configuration: config)
    let picker = SystemPicker { [weak self] results in
      guard let self else { return }
      self.picker = nil
      Task { @MainActor in
        let time = BackgroundTime(named: "stage picked files") {}
        let reply = await prepare(results.map(\.itemProvider))
        time.end()
        respond(.ok(reply))
      }
    }
    controller.delegate = picker
    controller.presentationController?.delegate = picker
    self.picker = picker
    top.present(controller, animated: true)
  }

  private func stage(_ provider: NSItemProvider) async -> [String: Any] {
    let id = UUID().uuidString
    var item: [String: Any] = ["id": id, "name": provider.suggestedName ?? ""]
    do {
      let file = try await load(provider, id: id)
      let facts = try await VideoProbe.facts(of: file)
      item.merge(Self.json(facts)) { _, new in new }
    } catch {
      let failure = VideoFailure.from(error, fallback: .unreadable)
      BareHostLogger.log("Video pick: \(failure.code.rawValue) \(failure.detail)")
      store.release(id)
      item["error"] = failure.code.rawValue
    }
    return item
  }

  private func load(_ provider: NSItemProvider, id: String) async throws -> URL {
    var watch: NSKeyValueObservation?
    defer { watch?.invalidate() }
    let steps = ProgressRelay { [weak self] percent in self?.report(id, percent) }
    let store = self.store
    return try await withCheckedThrowingContinuation { done in
      let progress = provider.loadFileRepresentation(
        forTypeIdentifier: UTType.movie.identifier
      ) { url, error in
        // The system deletes the file when this returns, so it is taken here.
        guard let url else {
          done.resume(throwing: VideoFailure.from(error, fallback: .unreadable))
          return
        }
        done.resume(with: Result { try store.stage(url, id: id) })
      }
      watch = progress.observe(\.fractionCompleted) { progress, _ in
        steps.send(progress.fractionCompleted)
      }
    }
  }

  private static func json(_ facts: VideoFacts) -> [String: Any] {
    var out: [String: Any] = [
      "bytes": facts.bytes, "sha256": facts.sha256, "durationMs": facts.durationMs,
      "width": facts.width, "height": facts.height, "rotation": facts.rotation,
      "codec": facts.codec, "bitrate": facts.bitrate, "hdr": facts.hdr,
      "hasTrimEdit": facts.hasTrimEdit,
      "canEncode": [
        "short720": VideoProbe.canEncode.short720, "short1080": VideoProbe.canEncode.short1080,
      ],
    ]
    if facts.fps > 0 { out["fps"] = facts.fps }
    if let value = facts.takenAt { out["takenAt"] = value }
    if let value = facts.audioCodec { out["audioCodec"] = value }
    if let value = facts.audioChannels { out["audioChannels"] = value }
    if let value = facts.keyframeGapMs { out["keyframeGapMs"] = value }
    return out
  }

  func shrink(
    id: String, request: VideoShrinkJob.Request,
    respond: @escaping (HostPluginRegistry.HostInvokeOutcome) -> Void
  ) {
    switch shrinkStep(id: id, runningId: running?.id) {
    case .start: break
    case .refuse: return respond(Self.failed(.busy))
    case .takeUp:
      running?.respond(Self.failed(.interrupted))
      running?.respond = respond
      return
    }
    guard let folder = store.folder(for: id), let source = store.source(for: id) else {
      return respond(Self.failed(.unreadable))
    }
    store.removeOutput(id)
    let job = VideoShrinkJob(source: source, folder: folder, request: request) {
      [weak self] percent in
      DispatchQueue.main.async { self?.report(id, percent) }
    }
    running = Running(id: id, job: job, respond: respond)
    // Short jobs finish after the app is left; one that runs out of time stops here.
    let time = BackgroundTime(named: "shrink video") { job.stop(.interrupted) }
    if UIApplication.shared.applicationState == .background { job.noteBackground() }
    UIApplication.shared.isIdleTimerDisabled = true
    Task {
      var result = await job.run()
      UIApplication.shared.isIdleTimerDisabled = false
      time.end()
      // The caller tries again at once, which only helps with the app in front.
      // The job counts as running until then, so a cancel still reaches it.
      if case .failure(let failure) = result, failure.code == .interrupted {
        await Self.appInFront()
      }
      let ended = running
      running = nil
      // A cancel that came just as the job finished still removes its files.
      if ended?.waiting.isEmpty == false { result = .failure(VideoFailure(.cancelled)) }
      switch result {
      case .success(let output):
        BareHostLogger.log(
          "Video shrunk: \(output.encoder) \(output.bytes) bytes in \(output.elapsedMs) ms")
        report(id, 100)
        ended?.respond(
          .ok([
            "path": output.file.path, "posterPath": output.poster.path, "bytes": output.bytes,
            "encoder": output.encoder, "elapsedMs": output.elapsedMs,
          ]))
      case .failure(let failure):
        BareHostLogger.log("Video not shrunk: \(failure.code.rawValue) \(failure.detail)")
        store.removeOutput(id)
        ended?.respond(Self.failed(failure.code))
      }
      ended?.waiting.forEach { $0() }
    }
  }

  private static func failed(_ code: VideoFailure.Code) -> HostPluginRegistry.HostInvokeOutcome {
    .ok(["error": code.rawValue])
  }

  private static func appInFront() async {
    guard UIApplication.shared.applicationState != .active else { return }
    await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
      var token: NSObjectProtocol?
      token = NotificationCenter.default.addObserver(
        forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main
      ) { _ in
        guard let seen = token else { return }
        token = nil
        NotificationCenter.default.removeObserver(seen)
        done.resume()
      }
    }
  }

  /// Answers once the job has let go of its files, so a new shrink can start at once.
  func cancel(_ id: String, then done: @escaping () -> Void) {
    let finish = { [store] in
      store.removeOutput(id)
      done()
    }
    guard running?.id == id else { return finish() }
    running?.waiting.append(finish)
    running?.job.stop(.cancelled)
  }

  func release(_ id: String, then done: @escaping () -> Void) {
    cancel(id) { [store] in
      store.release(id)
      done()
    }
  }

  /// The page loaded again, so it no longer knows any id. Ends its job and removes its files, or
  /// both would stay until the next launch.
  func pageRestarted() {
    for id in store.ids { release(id) {} }
  }

  private func report(_ id: String, _ percent: Int) {
    emit(
      "window.dispatchEvent(new CustomEvent('justus:videoProgress',{detail:{id:\(jsString(id)),percent:\(percent)}}))"
    )
  }
}

/// Asks the system for time to finish after the app is left. When it runs out,
/// `onExpired` stops the work; the system ends the app if the time is not given back.
@MainActor
private final class BackgroundTime {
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

/// Passes on the picker's own progress, which arrives on any thread.
private final class ProgressRelay {
  private let lock = NSLock()
  private var steps = PercentSteps()
  private let send: @MainActor (Int) -> Void

  init(_ send: @escaping @MainActor (Int) -> Void) { self.send = send }

  func send(_ fraction: Double) {
    lock.lock()
    let percent = steps.next(fraction: fraction, at: Double(DispatchTime.now().uptimeNanoseconds) / 1e9)
    lock.unlock()
    guard let percent else { return }
    Task { @MainActor in send(percent) }
  }
}

/// Answers once, with no results when the picker is cancelled or swiped away.
@MainActor
private final class SystemPicker: NSObject, PHPickerViewControllerDelegate,
  UIAdaptivePresentationControllerDelegate
{
  private var onPicked: (([PHPickerResult]) -> Void)?

  init(_ onPicked: @escaping ([PHPickerResult]) -> Void) { self.onPicked = onPicked }

  func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    picker.dismiss(animated: true)
    answer(results)
  }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    answer([])
  }

  private func answer(_ results: [PHPickerResult]) {
    let onPicked = self.onPicked
    self.onPicked = nil
    onPicked?(results)
  }
}

/// How long a call may take before the bridge gives up on it: a cloud download
/// or a ten-minute 4K source takes far longer than its 30 s default.
private let videoTimeout: TimeInterval = 60 * 60

func registerVideoHostPlugins(_ registry: HostPluginRegistry, host: VideoHost) {
  func on(
    _ event: String, timeout: TimeInterval = videoTimeout,
    _ handle: @escaping @MainActor (
      [String: Any], @escaping (HostPluginRegistry.HostInvokeOutcome) -> Void
    ) -> Void
  ) {
    registry.register(pluginId: "justus.media", event: event, timeout: timeout) {
      args, _, respond in
      Task { @MainActor in handle(args ?? [:], respond) }
    }
  }
  on("media.pickVideos") { args, respond in
    let limit = (args["limit"] as? NSNumber)?.intValue ?? MediaHostPlugins.maxPick
    host.pick(limit: min(max(limit, 1), MediaHostPlugins.maxPick), respond: respond)
  }
  on("media.pickMedia") { args, respond in
    let limit = (args["limit"] as? NSNumber)?.intValue ?? MediaHostPlugins.maxPick
    host.pickMedia(
      limit: min(max(limit, 1), MediaHostPlugins.maxPick),
      photosOnly: args["photosOnly"] as? Bool ?? false, respond: respond)
  }
  // An interrupted job answers when the app is opened again, which can take hours.
  on("media.shrinkVideo", timeout: HostPluginRegistry.maxInvokeTimeout) { args, respond in
    guard let id = args["id"] as? String, let request = shrinkRequest(args) else {
      respond(.fail(code: ErrorCodes.hostError, message: "Bad shrinkVideo arguments"))
      return
    }
    host.shrink(id: id, request: request, respond: respond)
  }
  on("media.cancelVideo") { args, respond in
    host.cancel(args["id"] as? String ?? "") { respond(.ok([:])) }
  }
  on("media.releaseVideo") { args, respond in
    host.release(args["id"] as? String ?? "") { respond(.ok([:])) }
  }
}

private func shrinkRequest(_ args: [String: Any]) -> VideoShrinkJob.Request? {
  func number(_ key: String) -> Double? { (args[key] as? NSNumber)?.doubleValue }
  func whole(_ key: String) -> Int? { number(key).flatMap { Int(exactly: $0.rounded()) } }
  guard let mode = (args["mode"] as? String).flatMap(VideoShrinkJob.Request.Mode.init),
    let width = whole("width"), let height = whole("height"),
    let videoBitrate = whole("videoBitrate"), let audioBitrate = whole("audioBitrate"),
    let maxFps = number("maxFps"), let keyframeSeconds = number("keyframeSeconds")
  else { return nil }
  return VideoShrinkJob.Request(
    mode: mode, width: width, height: height, videoBitrate: videoBitrate,
    audioBitrate: audioBitrate, maxFps: maxFps, keyframeSeconds: keyframeSeconds)
}
