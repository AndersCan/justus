// @vitest-environment happy-dom
import type { InAlbumHolders, Photo } from "@justus/core";
import { beforeEach, expect, test, vi } from "vite-plus/test";
import type { AlbumCover } from "../../cover-photo/cover-photo";
import {
  forgetColors,
  isPictureHere,
  knownColor,
  learnColors,
  LEARNED_AT_ONCE,
  READ_AT_ONCE,
  READ_WAIT_MS,
  readPictureColor,
} from "./day-colors";

function dayColorsTestCover(id: string): AlbumCover {
  const photo: Photo = {
    id,
    url: "http://127.0.0.1/photo.jpg",
    name: `${id}.jpg`,
    mime: "image/jpeg",
    size: 1,
    addedAt: 0,
    member: { key: "member", name: "Member" },
  };
  return { photo, pictureUrl: `http://127.0.0.1/${id}.jpg` };
}

function dayColorsTestSignal(): AbortSignal {
  return new AbortController().signal;
}

function dayColorsTestRead(): Promise<string> {
  return Promise.resolve("#000001");
}

async function dayColorsTestLearn(id: string): Promise<void> {
  await learnColors([dayColorsTestCover(id)], {
    signal: dayColorsTestSignal(),
    onLearned: () => {},
    readColor: dayColorsTestRead,
  });
}

beforeEach(() => {
  forgetColors();
});

test("a learned color is known until forgetColors, and nothing of it is written to the phone", async () => {
  localStorage.clear();
  await dayColorsTestLearn("a");
  const learned = knownColor("/a");
  forgetColors();
  expect({ learned, forgotten: knownColor("/a"), written: localStorage.length }).toEqual({
    learned: "#000001",
    forgotten: undefined,
    written: 0,
  });
});

test("isPictureHere is true for your own photo and for one whose file or preview is on this phone", () => {
  const away: InAlbumHolders = {
    kind: "inAlbum",
    here: false,
    previewHere: false,
    others: [],
    previews: [],
    waiting: [],
    quiet: [],
    unsure: [],
    former: [],
    left: [],
  };
  const here = { ...away, here: true };
  const preview = { ...away, previewHere: true };
  const asked = [{ mine: true }, { holders: here }, { holders: preview }, { holders: away }, {}];
  expect(asked.map(isPictureHere)).toEqual([true, true, true, false, false]);
});

test("learnColors reads READ_AT_ONCE pictures at a time, in the order given", async () => {
  const urls: string[] = [];
  let inFlight = 0;
  let mostInFlight = 0;
  const covers = ["a", "b", "c", "d", "e", "f", "g"].map(dayColorsTestCover);
  await learnColors(covers, {
    signal: dayColorsTestSignal(),
    onLearned: () => {},
    readColor: async (pictureUrl) => {
      urls.push(pictureUrl);
      inFlight += 1;
      mostInFlight = Math.max(mostInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 1));
      inFlight -= 1;
      return "#000001";
    },
  });
  expect(mostInFlight).toBe(READ_AT_ONCE);
  expect(urls).toEqual(covers.map((cover) => cover.pictureUrl));
});

test("learnColors does not read a picture whose color is known", async () => {
  await dayColorsTestLearn("a");
  const urls: string[] = [];
  await learnColors([dayColorsTestCover("a"), dayColorsTestCover("b")], {
    signal: dayColorsTestSignal(),
    onLearned: () => {},
    readColor: (pictureUrl) => {
      urls.push(pictureUrl);
      return dayColorsTestRead();
    },
  });
  expect(urls).toEqual([dayColorsTestCover("b").pictureUrl]);
});

test("learnColors reports each batch of LEARNED_AT_ONCE colors, then the rest at the end", async () => {
  const covers: AlbumCover[] = [];
  for (let index = 0; index < LEARNED_AT_ONCE + 6; index += 1) {
    covers.push(dayColorsTestCover(`p${index}`));
  }
  const batches: string[][] = [];
  await learnColors(covers, {
    signal: dayColorsTestSignal(),
    onLearned: (keys) => {
      batches.push(keys.slice());
    },
    readColor: dayColorsTestRead,
  });
  expect(batches.map((batch) => batch.length)).toEqual([LEARNED_AT_ONCE, 6]);
});

test("learnColors reports nothing when no color is new", async () => {
  await dayColorsTestLearn("a");
  let reports = 0;
  await learnColors([dayColorsTestCover("a")], {
    signal: dayColorsTestSignal(),
    onLearned: () => {
      reports += 1;
    },
    readColor: dayColorsTestRead,
  });
  expect(reports).toBe(0);
});

test("learnColors skips a picture with no color or a failed read, and does not try it again in the call", async () => {
  const reads: string[] = [];
  const reported: string[] = [];
  await learnColors(
    [
      dayColorsTestCover("a"),
      dayColorsTestCover("b"),
      dayColorsTestCover("c"),
      dayColorsTestCover("a"),
    ],
    {
      signal: dayColorsTestSignal(),
      onLearned: (keys) => {
        reported.push(...keys);
      },
      readColor: (pictureUrl) => {
        reads.push(pictureUrl);
        if (pictureUrl.endsWith("/b.jpg")) return Promise.reject(new Error("load"));
        if (pictureUrl.endsWith("/c.jpg")) return dayColorsTestRead();
        return Promise.resolve(undefined);
      },
    },
  );
  expect(reads).toEqual([
    "http://127.0.0.1/a.jpg",
    "http://127.0.0.1/b.jpg",
    "http://127.0.0.1/c.jpg",
  ]);
  expect(reported).toEqual(["/c"]);
});

test("learnColors starts no new read after abort, and reports nothing more", async () => {
  const controller = new AbortController();
  const covers: AlbumCover[] = [];
  for (let index = 0; index < 60; index += 1) covers.push(dayColorsTestCover(`p${index}`));
  let reports = 0;
  let reads = 0;
  await learnColors(covers, {
    signal: controller.signal,
    onLearned: () => {
      reports += 1;
      controller.abort();
    },
    readColor: () => {
      reads += 1;
      return dayColorsTestRead();
    },
  });
  expect(reports).toBe(1);
  expect(reads).toBeLessThan(covers.length);
});

test("learnColors resolves on abort even while a read never finishes", async () => {
  const controller = new AbortController();
  const done = learnColors([dayColorsTestCover("a")], {
    signal: controller.signal,
    onLearned: () => {},
    readColor: () => new Promise<string>(() => {}),
  });
  controller.abort();
  await expect(done).resolves.toBeUndefined();
});

test("readPictureColor ends its request when aborted, and after READ_WAIT_MS", async () => {
  const realImage = globalThis.Image;
  const ended: string[] = [];
  function HeldImage() {
    let fail = (_reason: Error): void => {};
    return {
      src: "",
      decode: () =>
        new Promise<void>((_resolve, reject) => {
          fail = reject;
        }),
      removeAttribute: (name: string) => {
        ended.push(name);
        fail(new Error("ended"));
      },
    };
  }
  globalThis.Image = HeldImage as unknown as typeof Image;
  vi.useFakeTimers();
  try {
    const controller = new AbortController();
    const aborted = readPictureColor("http://127.0.0.1/x.jpg", controller.signal);
    controller.abort();
    const late = readPictureColor("http://127.0.0.1/y.jpg", dayColorsTestSignal());
    vi.advanceTimersByTime(READ_WAIT_MS);
    expect(await Promise.all([aborted, late])).toEqual([undefined, undefined]);
    expect(ended).toEqual(["src", "src"]);
  } finally {
    vi.useRealTimers();
    globalThis.Image = realImage;
  }
});

test("readPictureColor gives undefined when the picture fails to load", async () => {
  const realImage = globalThis.Image;
  class FailingImage {
    crossOrigin = "";
    decoding = "";
    src = "";
    decode(): Promise<void> {
      return Promise.reject(new Error("load"));
    }
  }
  globalThis.Image = FailingImage as unknown as typeof Image;
  try {
    expect(await readPictureColor("http://127.0.0.1/x.jpg", dayColorsTestSignal())).toBeUndefined();
  } finally {
    globalThis.Image = realImage;
  }
});

test("readPictureColor gives undefined when the canvas has no 2d context", async () => {
  const realImage = globalThis.Image;
  const realCreate = document.createElement.bind(document);
  class LoadedImage {
    crossOrigin = "";
    decoding = "";
    src = "";
    decode(): Promise<void> {
      return Promise.resolve();
    }
  }
  const noContextCanvas = {
    width: 0,
    height: 0,
    getContext: () => null,
  } as unknown as HTMLCanvasElement;
  globalThis.Image = LoadedImage as unknown as typeof Image;
  document.createElement = ((tagName: string) =>
    tagName === "canvas" ? noContextCanvas : realCreate(tagName)) as typeof document.createElement;
  try {
    expect(await readPictureColor("http://127.0.0.1/x.jpg", dayColorsTestSignal())).toBeUndefined();
  } finally {
    globalThis.Image = realImage;
    document.createElement = realCreate;
  }
});
