import { justusMediaEvents } from "@justus/core";
import { expect, it } from "vite-plus/test";
import { createMediaPluginStub } from "./media-plugin.ts";

const { media } = justusMediaEvents;

it.each([
  media.pickMany(),
  media.capture(),
  media.pickVideos({ limit: 1 }),
  media.shrinkVideo({
    id: "one",
    mode: "encode",
    width: 1280,
    height: 720,
    videoBitrate: 2_500_000,
    audioBitrate: 96_000,
    maxFps: 30,
    keyframeSeconds: 2,
  }),
])("waits for the phone as long as the page does: $event", ({ event, timeoutMs }) => {
  const { hostTimeoutsMs } = createMediaPluginStub();
  expect(timeoutMs).toBeGreaterThan(30_000);
  expect(hostTimeoutsMs?.[event]).toBe(timeoutMs);
});
