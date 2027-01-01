import { describe, expect, it } from "vite-plus/test";
import { isKnownMobileData, networkSeen } from "./this-network";

describe("isKnownMobileData", () => {
  it("is false before this phone has reported its connection", () => {
    expect(isKnownMobileData()).toBe(false);
  });

  it("is true once this phone reports mobile data", () => {
    networkSeen({ mobileData: true });
    expect(isKnownMobileData()).toBe(true);
  });

  it("is false once this phone reports WiFi", () => {
    networkSeen({ mobileData: false });
    expect(isKnownMobileData()).toBe(false);
  });
});
