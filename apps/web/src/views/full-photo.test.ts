import type { Photo } from "@justus/core";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { fullPhotoEvents } from "../machines/photo/full-photo-machine";
import { createFullPhotoActor, createTellFullPhoto } from "./full-photo";

function photo(id: string, change: Partial<Photo> = {}): Photo {
  return {
    id,
    url: `/full/${id}`,
    thumbUrl: `/small/${id}`,
    name: `${id}.jpg`,
    mime: "image/jpeg",
    size: 1,
    addedAt: 0,
    member: { key: "m", name: "Anna" },
    ...change,
  };
}

interface HeldByOptions {
  connected: boolean;
}

function heldBy(name: string, options: HeldByOptions): Photo["holders"] {
  return {
    kind: "inAlbum",
    here: false,
    previewHere: false,
    others: [{ key: name, name, connected: options.connected }],
    quiet: [],
    unsure: [],
    waiting: [],
    previews: [],
    former: [],
    left: [],
  };
}

function videoOf(id: string): Photo {
  return {
    ...photo(id),
    video: { codec: "h264", quality: "default", durationMs: 1000, width: 1280, height: 720 },
  };
}

function rig(retry: () => void = () => {}) {
  const actor = createFullPhotoActor({ waitMs: 500, retry });
  const tell = createTellFullPhoto(actor);
  return { actor, tell };
}

function stateOf(actor: ReturnType<typeof createFullPhotoActor>) {
  return actor.snapshot().path[0];
}

describe("the small-copy wait", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test("shows the small copy only after the wait", () => {
    const { actor, tell } = rig();
    tell(photo("a", { holders: heldBy("Ben", { connected: false }) }), { changed: true });
    expect(stateOf(actor)).toBe("gettingFull");
    vi.advanceTimersByTime(499);
    expect(stateOf(actor)).toBe("gettingFull");
    vi.advanceTimersByTime(1);
    expect(stateOf(actor)).toBe("showingSmallCopy");
  });

  test("opening another photo cancels the earlier wait", () => {
    const { actor, tell } = rig();
    tell(photo("a", { holders: heldBy("Ben", { connected: false }) }), { changed: true });
    vi.advanceTimersByTime(300);
    tell(photo("b", { holders: heldBy("Ben", { connected: false }) }), { changed: true });
    vi.advanceTimersByTime(300);
    expect(stateOf(actor)).toBe("gettingFull");
    vi.advanceTimersByTime(200);
    expect(stateOf(actor)).toBe("showingSmallCopy");
    expect(actor.snapshot().context.id).toBe("/b");
  });

  test("a photo held here never waits", () => {
    const { actor, tell } = rig();
    tell(photo("a", { mine: true }), { changed: true });
    expect(stateOf(actor)).toBe("full");
    vi.advanceTimersByTime(5000);
    expect(stateOf(actor)).toBe("full");
  });

  test("a video sends nothing open", () => {
    const { actor, tell } = rig();
    tell(videoOf("v"), { changed: true });
    vi.advanceTimersByTime(5000);
    expect(stateOf(actor)).toBe("nothingOpen");
    expect(actor.snapshot().context.id).toBeUndefined();
  });
});

describe("the retry after a failure", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test("a holder going from not connected to connected calls retry once", async () => {
    let calls = 0;
    const { actor, tell } = rig(() => {
      calls += 1;
    });
    tell(photo("a", { holders: heldBy("Ben", { connected: false }) }), { changed: true });
    actor.send(fullPhotoEvents.requestLost.create({ id: "/a" }));
    expect(stateOf(actor)).toBe("requestFailed");

    tell(photo("a", { holders: heldBy("Ben", { connected: true }) }), { changed: false });
    await Promise.resolve();
    expect(stateOf(actor)).toBe("gettingFull");
    expect(calls).toBe(1);

    tell(photo("a", { holders: heldBy("Ben", { connected: true }) }), { changed: false });
    await Promise.resolve();
    expect(calls).toBe(1);
  });
});

test("an original nobody had is asked for again once the list says a phone with it is connected", () => {
  const { actor, tell } = rig();
  const holders = heldBy("Ben", { connected: false });
  tell(photo("a", { holders, originalState: "nobodyHasIt" }), { changed: true });
  expect(stateOf(actor)).toBe("nobodyHasIt");
  tell(photo("a", { holders: heldBy("Ben", { connected: true }) }), { changed: false });
  expect(stateOf(actor)).toBe("gettingFull");
  tell(photo("a", { holders, originalState: "nobodyHasIt" }), { changed: false });
  expect(stateOf(actor)).toBe("nobodyHasIt");
});
