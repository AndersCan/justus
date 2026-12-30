// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { connectDevicePrefs } from "./device-prefs";
import { readVideoSound, writeVideoSound } from "./video-sound";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.removeItem("justus:video-sound");
  connectDevicePrefs(() => {});
});

describe("the sound choice", () => {
  test("is absent until the person chooses", () => {
    expect(readVideoSound()).toBeUndefined();
  });

  test("is kept as the person chose it", () => {
    writeVideoSound("off");
    expect(readVideoSound()).toBe("off");
    writeVideoSound("on");
    expect(readVideoSound()).toBe("on");
  });

  test("an unknown saved value reads as no choice", () => {
    localStorage.setItem("justus:video-sound", "loud");
    expect(readVideoSound()).toBeUndefined();
  });

  test("a write reaches the phone's saved prefs under its key", () => {
    const sent: unknown[] = [];
    connectDevicePrefs((change) => {
      sent.push(change);
    });
    writeVideoSound("on");
    expect(sent).toEqual([{ key: "video-sound", value: "on" }]);
  });

  test("storage that throws reads as no choice and a write does not throw", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("storage unavailable");
      },
      setItem: () => {
        throw new Error("storage unavailable");
      },
    });
    expect(readVideoSound()).toBeUndefined();
    expect(() => writeVideoSound("off")).not.toThrow();
  });

  test("without localStorage a read is no choice and a write does not throw", () => {
    vi.stubGlobal("localStorage", undefined);
    expect(readVideoSound()).toBeUndefined();
    expect(() => writeVideoSound("on")).not.toThrow();
  });
});
