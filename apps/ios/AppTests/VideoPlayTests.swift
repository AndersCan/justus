import UIKit
import WebKit
import XCTest

/// Plays a video in the app itself. This bundle runs inside the app, so the web view, the page and
/// the backend are the ones a person gets.
@MainActor
final class VideoPlayTests: XCTestCase {
  /// What the page saw of the video (`e2e/video-in-app/play-video.js`).
  private struct Facts: Decodable {
    let width: Int, height: Int
    let duration: Double, at: Double
    let sound: Bool
    let part: String
  }

  private struct NotSeen: Error {
    let wanted: String
    let last: String
  }

  /// Long and hard to shrink, so most of it is not fetched yet when the test jumps ahead. Every
  /// frame is new, so a frozen picture shows.
  private let clip = ClipSpec(width: 640, height: 360, fps: 5, seconds: 180, grain: true)

  func testAVideoPlaysOnAfterAJump() async throws {
    executionTimeAllowance = 300
    let started = Date()
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent("play-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: folder) }
    let video = try await shrunkClip(in: folder)
    print("MEASURE play: made \(video.bytes) bytes in \(video.elapsedMs) ms")

    let page = try await openAlbum()
    print("MEASURE play: album open after \(Date().timeIntervalSince(started)) s")
    let added = try await page.callAsyncJavaScript(
      "return await videoCheck.upload({ video, poster, name: 'beach.mp4' })",
      arguments: [
        "video": try Data(contentsOf: video.file).base64EncodedString(),
        "poster": try Data(contentsOf: video.poster).base64EncodedString(),
      ],
      contentWorld: .page)
    let answer = String(describing: added ?? "nothing")
    XCTAssertTrue(answer.hasPrefix("20"), "the backend answered \(answer)")

    print("MEASURE play: uploaded after \(Date().timeIntervalSince(started)) s")

    let done = try await wait(for: "done ", seconds: 90) { try await self.step(on: page) }
    print("MEASURE play: \(done)")
    let facts = try JSONDecoder().decode(Facts.self, from: Data(done.dropFirst("done ".count).utf8))
    XCTAssertEqual(facts.width, clip.width)
    XCTAssertEqual(facts.height, clip.height)
    XCTAssertEqual(facts.duration, clip.seconds, accuracy: 1)
    XCTAssertTrue(facts.sound)
    XCTAssertEqual(facts.part, "206 1000")
  }

  /// Runs after the test above, on the same video, with an address that the backend does not know.
  func testBrokenAddressIsNotReportedAsPlaying() async throws {
    executionTimeAllowance = 120
    let page = try XCTUnwrap(webView())
    let broke = """
      const close = [...document.querySelectorAll('[role=dialog] button')]
        .find((it) => /^Close$/.test(it.getAttribute('aria-label') ?? it.textContent.trim()));
      close.click();
      while (document.querySelector('video')) await new Promise((next) => setTimeout(next, 50));
      window.broken = [];
      const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
      Object.defineProperty(HTMLMediaElement.prototype, 'src', {
        ...src,
        set(url) { const bad = `${url}x`; window.broken.push(bad); src.set.call(this, bad); },
      });
      delete window.videoCheck;
      return 'broke';
      """
    let did = try await text(page, broke)
    XCTAssertEqual(did, "broke")
    let again = try await openAlbum()
    do {
      let done = try await wait(for: "done ", seconds: 20) { try await self.step(on: again) }
      XCTFail("played: \(done)")
    } catch let missing as NotSeen {
      let hits = try await text(again, """
        const answers = await Promise.all(window.broken.map(async (url) => (await fetch(url)).status));
        return `${answers.length} addresses, first answers ${answers[0]}`;
        """)
      XCTAssertTrue(hits.hasSuffix("first answers 404"), hits)
      let seen = try await text(again, "return document.querySelector('[role=dialog]').innerText")
      print("MEASURE broken: \(hits) | \(missing.last) | \(seen.replacingOccurrences(of: "\n", with: " / "))")
    }
  }

  /// A clip that went through the app's own encoder.
  private func shrunkClip(in folder: URL) async throws -> VideoShrinkJob.Output {
    let source = try await VideoClips.make(clip, in: folder)
    let request = VideoShrinkJob.Request(
      mode: .encode, width: clip.width, height: clip.height, videoBitrate: 700_000,
      audioBitrate: 96_000, maxFps: 30, keyframeSeconds: 2)
    let job = VideoShrinkJob(source: source, folder: folder, request: request, onPercent: { _ in })
    return try await job.run().get()
  }

  /// The app's web view, once its page shows a new album.
  private func openAlbum() async throws -> WKWebView {
    let script = try String(
      contentsOf: XCTUnwrap(
        Bundle(for: VideoPlayTests.self).url(forResource: "play-video", withExtension: "js")),
      encoding: .utf8)
    var found: WKWebView?
    _ = try await wait(for: "in album", seconds: 60) {
      guard let page = self.webView(), page.url != nil, !page.isLoading else { return "no page yet" }
      found = page
      if try await self.text(page, "return typeof window.videoCheck") == "undefined" {
        _ = try await self.text(page, script + "\nreturn 'loaded'")
      }
      return try await self.text(page, "return videoCheck.openAlbum()")
    }
    return try XCTUnwrap(found)
  }

  /// WebKit counts a click from here as the person's own, so sound may start. A finger would also
  /// have to reach the page, so nothing of the app may lie over it at that place.
  private func step(on page: WKWebView) async throws -> String {
    let answer = try await text(page, "return videoCheck.step()")
    let words = answer.split(separator: " ")
    if words.count == 3, words[0] == "press", let x = Double(words[1]), let y = Double(words[2]) {
      let inset = page.scrollView.adjustedContentInset
      let place = page.convert(CGPoint(x: x + inset.left, y: y + inset.top), to: nil)
      let touched = page.window?.hitTest(place, with: nil)
      XCTAssertTrue(
        touched?.isDescendant(of: page) == true, "a touch lands on \(String(describing: touched))")
      _ = try await text(
        page, "document.elementFromPoint(\(x), \(y)).closest('button').click(); return 'pressed'")
    }
    if answer == "jumped" {
      let there = "const { buffered } = document.querySelector('video');"
        + "return [...Array(buffered.length).keys()].map((at) => buffered.end(at)).join(' ')"
      print("MEASURE play: fetched up to \(try await text(page, there)) s at the jump")
    }
    return answer
  }

  private func text(_ page: WKWebView, _ script: String) async throws -> String {
    let answer = try await page.callAsyncJavaScript(script, contentWorld: .page)
    return answer as? String ?? String(describing: answer)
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

  /// Asks until the answer starts with `wanted`.
  private func wait(
    for wanted: String, seconds: Double, _ ask: () async throws -> String
  ) async throws -> String {
    let end = Date().addingTimeInterval(seconds)
    var last = ""
    var told = ""
    while Date() < end {
      do {
        last = try await ask()
      } catch {
        last = "\(error)"  // The page can change while it is asked.
      }
      if last != told {
        print("PAGE \(last.prefix(300))")
        if let page = webView() {
          let probe = """
            const it = document.querySelector('video');
            if (!it) return `no video, ${document.visibilityState}`;
            return JSON.stringify({ ready: it.readyState, net: it.networkState, error: it.error?.message,
              code: it.error?.code, paused: it.paused, seeking: it.seeking, at: it.currentTime,
              ends: [...Array(it.buffered.length).keys()].map((at) => it.buffered.end(at)),
              can: it.canPlayType('video/mp4; codecs="avc1.4d401f, mp4a.40.2"'), shown: document.visibilityState });
            """
          let state = (try? await text(page, probe)) ?? "no answer"
          print("STATE \(state) url \(page.url?.path ?? "none") loading \(page.isLoading)")
        }
      }
      told = last
      if last.hasPrefix(wanted) { return last }
      try await Task.sleep(nanoseconds: 100_000_000)
    }
    throw NotSeen(wanted: wanted, last: last)
  }
}
