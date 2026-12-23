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
    let colours: Int
    let sound: Bool
    let part: String
    let wasBuffered: Bool
  }

  private struct NotSeen: Error {
    let wanted: String
    let last: String
  }

  /// Long and hard to shrink: most of it is not fetched yet when the test jumps ahead.
  private let clip = ClipSpec(width: 640, height: 360, fps: 10, seconds: 180, grain: true)

  func testAVideoPlaysOnAfterAJump() async throws {
    executionTimeAllowance = 480
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent("play-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: folder) }
    let video = try await shrunkClip(in: folder)
    print("MEASURE play: made \(video.bytes) bytes in \(video.elapsedMs) ms")

    let page = try await openAlbum()
    let added = try await page.callAsyncJavaScript(
      "return await videoCheck.upload({ video, poster, name: 'beach.mp4' })",
      arguments: [
        "video": try Data(contentsOf: video.file).base64EncodedString(),
        "poster": try Data(contentsOf: video.poster).base64EncodedString(),
      ],
      contentWorld: .page)
    let answer = String(describing: added ?? "nothing")
    XCTAssertTrue(answer.hasPrefix("20"), "the backend answered \(answer)")

    let done = try await wait(for: "done ", seconds: 90) { try await self.step(on: page) }
    print("MEASURE play: \(done)")
    let facts = try JSONDecoder().decode(Facts.self, from: Data(done.dropFirst("done ".count).utf8))
    XCTAssertEqual(facts.width, clip.width)
    XCTAssertEqual(facts.height, clip.height)
    XCTAssertEqual(facts.duration, clip.seconds, accuracy: 1)
    XCTAssertGreaterThan(facts.colours, 2, "one flat colour is no picture")
    XCTAssertTrue(facts.sound)
    XCTAssertEqual(facts.part, "206 1000")
    XCTAssertFalse(facts.wasBuffered, "the jump needed no new bytes, so it proves nothing")
  }

  /// Shows that the check above fails when the page gets no video: runs after it, in the same page.
  func testBlockedVideoIsNotReportedAsPlaying() async throws {
    let rules = #"[{"trigger":{"url-filter":"/photos/","resource-type":["media"]},"action":{"type":"block"}}]"#
    let made = try await WKContentRuleListStore.default().compileContentRuleList(
      forIdentifier: "no-video", encodedContentRuleList: rules)
    let page = try XCTUnwrap(webView())
    page.configuration.userContentController.add(try XCTUnwrap(made))
    page.reload()
    try await Task.sleep(nanoseconds: 3_000_000_000)
    let again = try await openAlbum()
    do {
      let done = try await wait(for: "done ", seconds: 30) { try await self.step(on: again) }
      XCTFail("played: \(done)")
    } catch let missing as NotSeen {
      let seen = try await text(again, "return document.querySelector('[role=dialog]')?.innerText ?? document.body.innerText")
      print("MEASURE blocked: \(missing.last) | \(seen.replacingOccurrences(of: "\n", with: " / "))")
    }
  }

  /// A clip that went through the app's own encoder.
  private func shrunkClip(in folder: URL) async throws -> VideoShrinkJob.Output {
    let source = try await VideoClips.make(clip, in: folder)
    let request = VideoShrinkJob.Request(
      mode: .encode, width: clip.width, height: clip.height, videoBitrate: 1_200_000,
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
    _ = try await wait(for: "in album", seconds: 150) {
      guard let page = self.webView(), page.url != nil, !page.isLoading else { return "no page yet" }
      found = page
      if try await self.text(page, "return typeof window.videoCheck") == "undefined" {
        _ = try await page.callAsyncJavaScript(script, contentWorld: .page)
      }
      return try await self.text(page, "return videoCheck.openAlbum()")
    }
    return try XCTUnwrap(found)
  }

  /// WebKit counts a click from here as the person's own, so sound may start.
  private func step(on page: WKWebView) async throws -> String {
    let answer = try await text(page, "return videoCheck.step()")
    let words = answer.split(separator: " ")
    if words.count == 3, words[0] == "press", let x = Double(words[1]), let y = Double(words[2]) {
      _ = try await page.callAsyncJavaScript(
        "document.elementFromPoint(x, y).closest('button').click()",
        arguments: ["x": x, "y": y], contentWorld: .page)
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
    while Date() < end {
      do {
        last = try await ask()
      } catch {
        last = "\(error)"  // The page can change while it is asked.
      }
      if last.hasPrefix(wanted) { return last }
      try await Task.sleep(nanoseconds: 100_000_000)
    }
    throw NotSeen(wanted: wanted, last: last)
  }
}
