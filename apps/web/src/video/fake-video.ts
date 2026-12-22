import type { Photo } from "@justus/core";

/** What a test sets on a video element that no browser plays. */
export interface FakeVideo {
  element: HTMLVideoElement;
  /** Every method call and source change, in order. */
  calls: string[];
  /** Makes the next play() fail with this DOMException name. */
  refusePlayWith(name: string): void;
  /** Sets the element's error code and reports it. */
  fail(code: number): void;
  /** Reports one of the element's events. */
  emit(name: string): void;
}

/** A video element whose playing is scripted: a new source clears its error and stops it, like a browser. */
export function fakeVideo(page: Document): FakeVideo {
  const element = page.createElement("video");
  const calls: string[] = [];
  const playing = { isPaused: true, errorCode: 0, refusal: "" };
  const setAttribute = element.setAttribute.bind(element);
  Object.defineProperties(element, {
    paused: { get: () => playing.isPaused },
    error: { get: () => (playing.errorCode === 0 ? null : { code: playing.errorCode }) },
    src: {
      set: (url: string) => {
        calls.push(`src ${url}`);
        playing.isPaused = true;
        playing.errorCode = 0;
        setAttribute("src", url);
      },
    },
  });
  element.load = () => void calls.push("load");
  element.pause = () => {
    calls.push("pause");
    playing.isPaused = true;
  };
  element.play = () => {
    calls.push("play");
    playing.isPaused = false;
    if (playing.refusal === "") {
      return Promise.resolve();
    }
    return Promise.reject(new DOMException("refused", playing.refusal));
  };
  return {
    element,
    calls,
    refusePlayWith: (name) => {
      playing.refusal = name;
    },
    fail: (code) => {
      playing.errorCode = code;
      element.dispatchEvent(new Event("error"));
    },
    emit: (name) => void element.dispatchEvent(new Event(name)),
  };
}

/** What a test says about a shared video; the rest is Ben's 0:42 portrait video, with Ben's phone connected. */
export interface VideoFacts {
  id?: string;
  codec?: string;
  mine?: boolean;
  here?: boolean;
  isFriendConnected?: boolean;
}

export function videoPhoto(facts: VideoFacts = {}): Photo {
  const id = facts.id ?? "a";
  const friend = { key: "b", name: "Ben", connected: facts.isFriendConnected ?? true };
  return {
    id,
    url: `http://phone.test/${id}`,
    name: "beach.mp4",
    mime: "video/mp4",
    size: 12_000_000,
    addedAt: 0,
    mine: facts.mine,
    member: { key: "b", name: "Ben" },
    video: {
      codec: facts.codec ?? "h264",
      durationMs: 42_000,
      width: 720,
      height: 1280,
      quality: "default",
    },
    holders: {
      kind: "inAlbum",
      here: facts.here ?? false,
      previewHere: true,
      others: [friend],
      quiet: [],
      unsure: [],
      waiting: [],
      previews: [],
      former: [],
      left: [],
    },
  };
}

export interface FindOptions {
  selector: string;
}

/** The first element for this selector; the test fails when there is none. */
export function find(host: ParentNode, options: FindOptions): HTMLElement {
  const element = host.querySelector<HTMLElement>(options.selector);
  if (!element) {
    throw new Error(`nothing matches ${options.selector}`);
  }
  return element;
}
