// @vitest-environment happy-dom
import { expect, test } from "vite-plus/test";
import { networkSeen } from "../network/this-network";
import { videoPhoto } from "./fake-video";
import { videoBrowser } from "./this-browser";

test("a video is fetched on opening once the phone said it is off mobile data, until it is on it", () => {
  const browser = videoBrowser(() => document);
  const beforeNews = browser.mayFetchUnasked(videoPhoto());
  networkSeen({ mobileData: false });
  const onWifi = browser.mayFetchUnasked(videoPhoto());
  networkSeen({ mobileData: true });
  const onMobileData = browser.mayFetchUnasked(videoPhoto());
  expect({ beforeNews, onWifi, onMobileData }).toEqual({
    beforeNews: false,
    onWifi: true,
    onMobileData: false,
  });
});
