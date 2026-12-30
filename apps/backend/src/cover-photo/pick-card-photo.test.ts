import { describe, expect, it, vi } from "vite-plus/test";
import type { Photo } from "@justus/core";
import { MOST_ASKING_MS, pickCardPhoto } from "./pick-card-photo";

const ANA = { key: "ana", name: "Ana" };
const BEN = { key: "ben", name: "Ben" };

function photo(id: string, over: Partial<Photo> = {}): Photo {
  return {
    id,
    url: `http://127.0.0.1:8080/full/${id}`,
    name: `IMG_${id}.JPG`,
    mime: "image/jpeg",
    size: 1024,
    addedAt: 1_767_052_800_000,
    member: BEN,
    thumbUrl: `http://127.0.0.1:8080/thumb/${id}`,
    ...over,
  };
}

function askRecorder(here: readonly string[]) {
  const asked: string[] = [];
  return {
    asked,
    isPictureHere(askedPhoto: Photo): Promise<boolean> {
      asked.push(askedPhoto.id);
      return Promise.resolve(here.includes(askedPhoto.id));
    },
  };
}

describe("pickCardPhoto edges", () => {
  it("resolves to undefined for no photos, asking nothing", async () => {
    const recorder = askRecorder([]);
    const picked = await pickCardPhoto([], {
      marked: undefined,
      isPictureHere: recorder.isPictureHere,
    });
    expect(picked).toBeUndefined();
    expect(recorder.asked).toEqual([]);
  });

  it("when the marked photo is not here, the walk goes on to the others in the given order", async () => {
    const photos = [photo("k7Qd2sVa"), photo("Pm4rT8xy"), photo("Zc9w1Lhe")];
    const recorder = askRecorder(["k7Qd2sVa"]);
    const picked = await pickCardPhoto(photos, {
      marked: "ben:Zc9w1Lhe",
      isPictureHere: recorder.isPictureHere,
    });
    expect(picked).toBe(photos[0]);
    expect(recorder.asked).toEqual(["Zc9w1Lhe", "k7Qd2sVa"]);
  });

  it("a marked key with the right id but another member's key names none of the photos", async () => {
    const photos = [photo("k7Qd2sVa"), photo("Pm4rT8xy")];
    const recorder = askRecorder(["Pm4rT8xy"]);
    const picked = await pickCardPhoto(photos, {
      marked: "ana:k7Qd2sVa",
      isPictureHere: recorder.isPictureHere,
    });
    expect(picked).toBe(photos[1]);
    expect(recorder.asked).toEqual(["k7Qd2sVa", "Pm4rT8xy"]);
  });

  it("a marked mine photo with a thumbUrl wins over an earlier photo that is here", async () => {
    const photos = [photo("k7Qd2sVa"), photo("Hn5vB3gu", { member: ANA, mine: true })];
    const recorder = askRecorder(["k7Qd2sVa"]);
    const picked = await pickCardPhoto(photos, {
      marked: "ana:Hn5vB3gu",
      isPictureHere: recorder.isPictureHere,
    });
    expect(picked).toBe(photos[1]);
    expect(recorder.asked).toEqual([]);
  });

  it("a lone mine photo that has a video and no thumbUrl gives undefined, without asking", async () => {
    const video: Photo["video"] = JSON.parse(
      '{"codec":"h264","seconds":3,"width":640,"height":480}',
    );
    const photos = [photo("Hn5vB3gu", { member: ANA, mine: true, thumbUrl: undefined, video })];
    const recorder = askRecorder([]);
    const picked = await pickCardPhoto(photos, {
      marked: undefined,
      isPictureHere: recorder.isPictureHere,
    });
    expect(picked).toBeUndefined();
    expect(recorder.asked).toEqual([]);
  });

  it("an ask rejected after it was given up is not an unhandled rejection", async () => {
    const unhandled: unknown[] = [];
    function onUnhandled(reason: unknown): void {
      unhandled.push(reason);
    }
    process.on("unhandledRejection", onUnhandled);
    vi.useFakeTimers();
    let fail: (reason: Error) => void = () => {};
    try {
      const photos = [photo("k7Qd2sVa")];
      const picking = pickCardPhoto(photos, {
        marked: undefined,
        isPictureHere: () => new Promise<boolean>((_, reject) => (fail = reject)),
      });
      await vi.advanceTimersByTimeAsync(MOST_ASKING_MS);
      expect(await picking).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
    fail(new Error("drive offline"));
    await new Promise((resolve) => setImmediate(resolve));
    process.off("unhandledRejection", onUnhandled);
    expect(unhandled).toEqual([]);
  });
});
