// @vitest-environment happy-dom
import { afterEach, describe, expect, test } from "vite-plus/test";
import { readVideoSound, writeVideoSound } from "./video-sound";

afterEach(() => {
  localStorage.removeItem("justus:video-sound");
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
});
