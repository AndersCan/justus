import { describe, expect, it } from "vite-plus/test";
import { APP_STORE_URL, PLAY_STORE_URL, storeUrlFor } from "./store-link";

const MAC_SAFARI =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15";
const IPAD_WEBVIEW =
  "Mozilla/5.0 (Macintosh; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
const ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36";
const LINUX = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36";

describe("storeUrlFor", () => {
  it("sends Android to the Play listing", () => {
    expect(storeUrlFor({ userAgent: ANDROID, maxTouchPoints: 5 })).toBe(PLAY_STORE_URL);
    expect(PLAY_STORE_URL).toBe("https://play.google.com/store/apps/details?id=no.cankode.justus");
  });

  it("sends an iPhone to the App Store listing", () => {
    expect(storeUrlFor({ userAgent: IPHONE, maxTouchPoints: 5 })).toBe(APP_STORE_URL);
    expect(APP_STORE_URL).toBe("https://apps.apple.com/app/id6849627255");
  });

  it("sends an iPad that calls itself Macintosh, with touch, to the App Store", () => {
    expect(storeUrlFor({ userAgent: IPAD_WEBVIEW, maxTouchPoints: 5 })).toBe(APP_STORE_URL);
  });

  it("leaves a Mac without touch with no link", () => {
    expect(storeUrlFor({ userAgent: MAC_SAFARI, maxTouchPoints: 0 })).toBeUndefined();
    expect(storeUrlFor({ userAgent: MAC_SAFARI, maxTouchPoints: 1 })).toBeUndefined();
  });

  it("leaves Linux with no link", () => {
    expect(storeUrlFor({ userAgent: LINUX, maxTouchPoints: 0 })).toBeUndefined();
  });

  it("leaves an empty user agent with no link", () => {
    expect(storeUrlFor({ userAgent: "", maxTouchPoints: 0 })).toBeUndefined();
  });
});
