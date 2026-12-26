import { describe, expect, test } from "vite-plus/test";
import { fullPhotoEvents, fullPhotoMachine, isFullPhotoState } from "./full-photo-machine";

function start() {
  return fullPhotoMachine.create();
}
function stateOf(actor: ReturnType<typeof start>) {
  return actor.snapshot().path[0];
}
function ctxOf(actor: ReturnType<typeof start>) {
  return actor.snapshot().context;
}

describe("full-photo machine", () => {
  test("starts with nothing open", () => {
    const actor = start();
    expect(stateOf(actor)).toBe("nothingOpen");
    expect(ctxOf(actor)).toEqual({ id: undefined, retries: 0 });
  });

  test("a photo held here is full at once", () => {
    const actor = start();
    actor.send(fullPhotoEvents.photoOpened.create({ id: "a", isHere: true }));
    expect(stateOf(actor)).toBe("full");
    expect(ctxOf(actor).id).toBe("a");
  });

  test("a photo held elsewhere is asked for", () => {
    const actor = start();
    actor.send(fullPhotoEvents.photoOpened.create({ id: "a", isHere: false }));
    expect(stateOf(actor)).toBe("gettingFull");
  });

  test("waited moves a waiting photo to the small copy, and drawn makes it full", () => {
    const actor = start();
    actor.send(fullPhotoEvents.photoOpened.create({ id: "a", isHere: false }));
    actor.send(fullPhotoEvents.waited.create({ id: "a" }));
    expect(stateOf(actor)).toBe("showingSmallCopy");
    actor.send(fullPhotoEvents.drawn.create({ id: "a" }));
    expect(stateOf(actor)).toBe("full");
  });

  test("drawn also arrives while waiting", () => {
    const actor = start();
    actor.send(fullPhotoEvents.photoOpened.create({ id: "a", isHere: false }));
    actor.send(fullPhotoEvents.drawn.create({ id: "a" }));
    expect(stateOf(actor)).toBe("full");
  });

  test("failed moves a waiting or small-copy photo to requestFailed", () => {
    const actor = start();
    actor.send(fullPhotoEvents.photoOpened.create({ id: "a", isHere: false }));
    actor.send(fullPhotoEvents.requestLost.create({ id: "a" }));
    expect(stateOf(actor)).toBe("requestFailed");

    const small = start();
    small.send(fullPhotoEvents.photoOpened.create({ id: "a", isHere: false }));
    small.send(fullPhotoEvents.waited.create({ id: "a" }));
    small.send(fullPhotoEvents.requestLost.create({ id: "a" }));
    expect(stateOf(small)).toBe("requestFailed");
  });

  test("a failed photo that is drawn later is full", () => {
    const actor = start();
    actor.send(fullPhotoEvents.photoOpened.create({ id: "a", isHere: false }));
    actor.send(fullPhotoEvents.requestLost.create({ id: "a" }));
    actor.send(fullPhotoEvents.drawn.create({ id: "a" }));
    expect(stateOf(actor)).toBe("full");
  });

  test("events for another photo id are ignored for drawn, failed and waited", () => {
    const actor = start();
    actor.send(fullPhotoEvents.photoOpened.create({ id: "a", isHere: false }));
    actor.send(fullPhotoEvents.waited.create({ id: "b" }));
    expect(stateOf(actor)).toBe("gettingFull");
    actor.send(fullPhotoEvents.requestLost.create({ id: "b" }));
    expect(stateOf(actor)).toBe("gettingFull");
    actor.send(fullPhotoEvents.waited.create({ id: "a" }));
    actor.send(fullPhotoEvents.drawn.create({ id: "b" }));
    expect(stateOf(actor)).toBe("showingSmallCopy");
    actor.send(fullPhotoEvents.requestLost.create({ id: "b" }));
    expect(stateOf(actor)).toBe("showingSmallCopy");
  });

  test("a holder connecting after a failure asks again once, counting the retry", () => {
    const actor = start();
    actor.send(fullPhotoEvents.photoOpened.create({ id: "a", isHere: false }));
    actor.send(fullPhotoEvents.requestLost.create({ id: "a" }));
    actor.send(fullPhotoEvents.holderConnected.create());
    expect(stateOf(actor)).toBe("gettingFull");
    expect(ctxOf(actor).retries).toBe(1);
  });

  test("a holder connecting while not failed changes nothing", () => {
    const actor = start();
    actor.send(fullPhotoEvents.photoOpened.create({ id: "a", isHere: false }));
    actor.send(fullPhotoEvents.holderConnected.create());
    expect(stateOf(actor)).toBe("gettingFull");
    expect(ctxOf(actor).retries).toBe(0);
  });

  test("opening another photo resets the state and the retries", () => {
    const actor = start();
    actor.send(fullPhotoEvents.photoOpened.create({ id: "a", isHere: false }));
    actor.send(fullPhotoEvents.requestLost.create({ id: "a" }));
    actor.send(fullPhotoEvents.holderConnected.create());
    actor.send(fullPhotoEvents.photoOpened.create({ id: "b", isHere: true }));
    expect(stateOf(actor)).toBe("full");
    expect(ctxOf(actor)).toEqual({ id: "b", retries: 0 });
  });

  test("closing returns to nothingOpen from any state", () => {
    const actor = start();
    actor.send(fullPhotoEvents.photoOpened.create({ id: "a", isHere: false }));
    actor.send(fullPhotoEvents.waited.create({ id: "a" }));
    actor.send(fullPhotoEvents.closed.create());
    expect(stateOf(actor)).toBe("nothingOpen");
    expect(ctxOf(actor)).toEqual({ id: undefined, retries: 0 });
  });

  test("isFullPhotoState accepts only the machine's state names", () => {
    expect(isFullPhotoState("showingSmallCopy")).toBe(true);
    expect(isFullPhotoState("requestFailed")).toBe(true);
    expect(isFullPhotoState("nope")).toBe(false);
    expect(isFullPhotoState(undefined)).toBe(false);
  });
});
