import { justusMediaEvents, type ShrinkVideoArgs } from "@justus/core";
import { expect, it } from "vite-plus/test";
import { createMediaPluginStub } from "./media-plugin.ts";

const { media } = justusMediaEvents;

const HOUR_MS = 3_600_000;

const shrink: ShrinkVideoArgs = {
  id: "one",
  mode: "encode",
  width: 1280,
  height: 720,
  videoBitrate: 2_500_000,
  audioBitrate: 96_000,
  maxFps: 30,
  keyframeSeconds: 2,
};

it.each([
  media.pickMany(),
  media.pickMedia({ limit: 1 }),
  media.capture(),
  media.pickVideos({ limit: 1 }),
  media.shrinkVideo(shrink),
])("waits for the phone as long as the page does: $event", ({ event, timeoutMs }) => {
  const { hostTimeoutsMs } = createMediaPluginStub();
  expect(timeoutMs).toBeGreaterThan(30_000);
  expect(hostTimeoutsMs?.[event]).toBe(timeoutMs);
});

it("leaves time for the phone to fetch the picked videos from the cloud", () => {
  expect(media.pickMedia({ limit: 1 }).timeoutMs).toBeGreaterThanOrEqual(HOUR_MS);
  expect(media.pickVideos({ limit: 1 }).timeoutMs).toBeGreaterThanOrEqual(HOUR_MS);
});

it("keeps a shrink that was interrupted overnight, which the phone answers when the app is opened", () => {
  const overnight = 12 * HOUR_MS;
  expect(media.shrinkVideo(shrink).timeoutMs).toBeGreaterThan(overnight);
});
