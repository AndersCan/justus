import UIKit
import WebKit

/// Plays a video in the app itself, for `scripts/play-video.ts`. This library is loaded into the
/// built app, so the web view, the page and the backend are the ones a person gets. It tells what
/// it sees, one line at a time, in the file named by `PLAY_CHECK_LOG`; the script judges it.
@_cdecl("startPlayCheck")
func startPlayCheck() {
  PlayCheck.say("loaded")
  Task { @MainActor in
    do {
      try await PlayCheck().run()
    } catch {
      PlayCheck.say("error \(error)")
    }
  }
}

@MainActor
private final class PlayCheck {
  private struct Missing: Error { let what: String }

  nonisolated private static let started = Date()

  /// Long, so that most of it is not fetched yet when the page jumps ahead. Every frame is new, so
  /// a frozen picture shows, and few of them keep the encoder's work small.
  private let clip = ClipSpec(width: 640, height: 360, fps: 5, seconds: 180, grain: true)

  nonisolated static func say(_ text: String) {
    let line = text.replacingOccurrences(of: "\n", with: " / ")
    NSLog("PLAYCHECK %@", line)
    let after = String(format: "%.1f", Date().timeIntervalSince(started))
    guard let path = ProcessInfo.processInfo.environment["PLAY_CHECK_LOG"],
      let log = FileHandle(forWritingAtPath: path)
    else { return }
    log.seekToEndOfFile()
    log.write(Data("\(after) \(line)\n".utf8))
    try? log.close()
  }

  func run() async throws {
    Self.say("start")
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent("play-check")
    try? FileManager.default.removeItem(at: folder)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let video = try await shrunkClip(in: folder)
    Self.say("made \(video.bytes) bytes in \(video.elapsedMs) ms")

    let page = try await openAlbum()
    let answer = try await text(
      page, "return await videoCheck.upload({ video, poster, name: 'beach.mp4' })",
      arguments: [
        "video": try Data(contentsOf: video.file).base64EncodedString(),
        "poster": try Data(contentsOf: video.poster).base64EncodedString(),
      ])
    Self.say("upload \(answer)")

    let played = try await follow(page, seconds: 90)
    Self.say("played \(played)")
    guard played.hasPrefix("done ") else { return }
    Self.say("heard \(try await text(page, hearing))")

    Self.say(try await text(page, breaking))
    _ = try await openAlbum()
    let broken = try await follow(page, seconds: 30)
    Self.say("broken \(try await text(page, brokenAnswers)) \(broken)")
  }

  /// A clip that went through the app's own encoder.
  private func shrunkClip(in folder: URL) async throws -> VideoShrinkJob.Output {
    let source = try await VideoClips.make(clip, in: folder)
    let request = VideoShrinkJob.Request(
      mode: .encode, width: clip.width, height: clip.height, videoBitrate: 400_000,
      audioBitrate: 96_000, maxFps: 30, keyframeSeconds: 2)
    let job = VideoShrinkJob(source: source, folder: folder, request: request, onPercent: { _ in })
    return try await job.run().get()
  }

  /// Gives the page `play-video.js` and goes through the first screens to an album.
  private func openAlbum() async throws -> WKWebView {
    let path = ProcessInfo.processInfo.environment["PLAY_CHECK_SCRIPT"] ?? ""
    let script = try String(contentsOfFile: path, encoding: .utf8)
    Self.say("look for an album")
    var last = ""
    for _ in 0..<240 {
      if let page = webView(), page.url != nil, !page.isLoading {
        let ask = "if (!window.videoCheck) { \(script)\n } return videoCheck.openAlbum();"
        let answer = (try? await text(page, ask)) ?? "no answer"
        if answer != last { Self.say("page \(answer.prefix(200))") }
        last = answer
        if answer == "in album" { return page }
      }
      try await Task.sleep(nanoseconds: 500_000_000)
    }
    throw Missing(what: "an album")
  }

  /// Steps towards a playing video; answers the last thing the page said.
  private func follow(_ page: WKWebView, seconds: Double) async throws -> String {
    let end = Date().addingTimeInterval(seconds)
    var last = ""
    while Date() < end {
      let answer: String
      do {
        answer = try await text(page, "return videoCheck.step()")
      } catch {
        answer = "\(error)"
      }
      if answer != last { Self.say("step \(answer.prefix(400))") }
      last = answer
      if answer.hasPrefix("done ") { break }
      if answer.hasPrefix("press ") { try await press(answer, on: page) }
      if answer == "jumped" { Self.say("fetched up to \(try await text(page, fetched)) s") }
      try await Task.sleep(nanoseconds: 250_000_000)
    }
    return last
  }

  /// WebKit counts a click from here as the person's own, so sound may start. A finger would also
  /// have to reach the page, so nothing of the app may lie over it at that place.
  private func press(_ answer: String, on page: WKWebView) async throws {
    let words = answer.split(separator: " ")
    guard words.count == 3, let x = Double(words[1]), let y = Double(words[2]) else {
      throw Missing(what: "a place to press")
    }
    let inset = page.scrollView.adjustedContentInset
    let place = page.convert(CGPoint(x: x + inset.left, y: y + inset.top), to: nil)
    guard let touched = page.window?.hitTest(place, with: nil), touched.isDescendant(of: page) else {
      throw Missing(what: "a page that a finger can reach")
    }
    let click = "document.elementFromPoint(\(x), \(y))?.closest('button')?.click(); return 'pressed'"
    Self.say(try await text(page, click))
  }

  /// The Swift forms of this call are in a library that only iOS 26 and later have, and an older
  /// iOS ends the app at launch when it is missing. This is the Objective-C one.
  private func text(
    _ page: WKWebView, _ script: String, arguments: [String: Any] = [:]
  ) async throws -> String {
    try await withCheckedThrowingContinuation { continuation in
      page.__callAsyncJavaScript(script, arguments: arguments, inFrame: nil, in: .page) {
        answer, error in
        if let error {
          continuation.resume(throwing: error)
        } else {
          continuation.resume(returning: answer as? String ?? "nothing")
        }
      }
    }
  }

  private func webView() -> WKWebView? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    var views: [UIView] = scenes.flatMap(\.windows)
    while let view = views.popLast() {
      if let page = view as? WKWebView { return page }
      views += view.subviews
    }
    return nil
  }
}

private let fetched = """
  const { buffered } = document.querySelector('video');
  return [...Array(buffered.length).keys()].map((at) => Math.round(buffered.end(at))).join(' ');
  """

/// The loudest pitch that the decoder gives, so a track that is there but silent does not count.
private let hearing = """
  const video = document.querySelector('video');
  const context = new AudioContext();
  void context.resume();
  const meter = new AnalyserNode(context, { fftSize: 8192 });
  context.createMediaElementSource(video).connect(meter).connect(context.destination);
  const levels = new Uint8Array(meter.frequencyBinCount);
  const from = video.currentTime;
  for (let turn = 0; turn < 40; turn += 1) {
    await new Promise((next) => setTimeout(next, 250));
    meter.getByteFrequencyData(levels);
    const top = levels.indexOf(Math.max(...levels));
    if (levels[top] > 100) return `${Math.round((top * context.sampleRate) / meter.fftSize)} Hz`;
  }
  return `nothing, ${context.state}, from ${from} to ${video.currentTime}`;
  """

/// Closes the video and gives every later one an address that the backend does not know.
private let breaking = """
  [...document.querySelectorAll('[role=dialog] button')]
    .find((it) => /^Close$/.test(it.getAttribute('aria-label') ?? it.textContent.trim())).click();
  for (let turn = 0; document.querySelector('video') && turn < 200; turn += 1) {
    await new Promise((next) => setTimeout(next, 50));
  }
  window.broken = [];
  const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
  Object.defineProperty(HTMLMediaElement.prototype, 'src', {
    ...src,
    set(url) {
      window.broken.push(`${url}x`);
      src.set.call(this, `${url}x`);
    },
  });
  delete window.videoCheck;
  return 'broke the address';
  """

private let brokenAnswers = """
  const answers = await Promise.all(window.broken.map(async (url) => (await fetch(url)).status));
  return `${answers.length} loads, first ${answers[0]};`;
  """
