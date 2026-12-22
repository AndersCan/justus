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
