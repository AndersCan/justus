/**
 * The phone app closed while a video was made smaller. Each start of the app is a new port, so the
 * next page finds an empty localStorage: a new browser context here. The worklet and its files stay.
 *
 *   pnpm test:e2e e2e/video-app-closed.spec.ts
 */
import { MessageProtocol, MessageType } from "@ekrooh/bare/core";
import { type Browser, expect, test } from "@playwright/test";
import { copyText } from "./copy.ts";

const ALBUM = "Closed too early";
const CLIP = {
  id: "clip-1",
  name: "party.mp4",
  bytes: 120_000_000,
  sha256: "a".repeat(64),
  durationMs: 60_000,
  width: 1920,
  height: 1080,
  rotation: 0,
  codec: "hevc",
  fps: 30,
  bitrate: 16_000_000,
  hdr: false,
  hasTrimEdit: false,
  canEncode: { short720: true, short1080: true },
};

/** Opens the app as the phone does. The phone's own calls are answered here; the rest reaches the worklet. */
async function startPhoneApp(browser: Browser) {
  const context = await browser.newContext();
  const protocol = new MessageProtocol();
  /** Notes about videos the worklet has written, and shrinks asked of the phone, in order. */
  const steps: string[] = [];
  const noteIds = new Set<unknown>();
  await context.addInitScript(() => Object.assign(window, { BareShell: true }));
  await context.routeWebSocket(/.*/, (page) => {
    const worklet = page.connectToServer();
    page.onMessage((data) => {
      const { header } = protocol.decode(Buffer.from(data));
      const call = Object.fromEntries(Object.entries(header));
      if (call.event === "media.pickVideos") {
        const reply = { ...call, type: "INVOKE_RESPONSE", result: { items: [CLIP] } };
        page.send(Buffer.from(protocol.encode(MessageType.ENVELOPE, reply)));
        return;
      }
      if (call.event === "media.shrinkVideo") {
        steps.push("shrink asked");
        return;
      }
      if (call.event === "prefs.write" && JSON.stringify(call).includes(CLIP.name)) {
        noteIds.add(call.requestId);
      }
      worklet.send(data);
    });
    worklet.onMessage((data) => {
      const { header } = protocol.decode(Buffer.from(data));
      if ("requestId" in header && noteIds.delete(header.requestId)) {
        steps.push("note written");
      }
      page.send(data);
    });
  });
  const page = await context.newPage();
  await page.goto("/index.html");
  await expect(page.locator("[data-app-shell]")).toBeVisible();
  return { context, page, steps };
}

test("a video that was being made smaller when the phone app closed is named at the next start, once", async ({
  browser,
}) => {
  const first = await startPhoneApp(browser);
  await first.page.goto("/sharing");
  await first.page.getByLabel(copyText("albums.album_name")).fill(ALBUM);
  await first.page.getByRole("button", { name: copyText("albums.create_album") }).click();
  await first.page.getByRole("link", { name: copyText("album.see_photos_in_this_album") }).click();
  await first.page.getByRole("button", { name: copyText("video_add.add_videos") }).click();
  await expect.poll(() => first.steps.at(-1)).toBe("shrink asked");
  const steps = [...first.steps];
  await first.context.close();

  const closed = copyText("video_add.closed_while_adding");
  const second = await startPhoneApp(browser);
  await second.page.getByRole("link", { name: copyText("gallery.albums"), exact: true }).click();
  await second.page.locator("[data-album-card]", { hasText: ALBUM }).click();
  await expect(second.page.getByText(closed)).toBeVisible();
  await expect(second.page.getByText(CLIP.name)).toBeVisible();
  // The note was kept before the work began, so a kill right after cannot lose it.
  expect(steps).toEqual(["note written", "shrink asked"]);
  await second.context.close();

  const third = await startPhoneApp(browser);
  await third.page.getByRole("link", { name: copyText("gallery.albums"), exact: true }).click();
  await third.page.locator("[data-album-card]", { hasText: ALBUM }).click();
  await expect(third.page.locator("[data-add-photos]")).toBeVisible();
  await expect(third.page.getByText(closed)).toHaveCount(0);
  await third.context.close();
});
