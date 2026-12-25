import type { Either } from "@ekrooh/bare/core";
import { NETWORK_CHANGED_EVENT, type NetworkStatus } from "@justus/core";
import { describe, expect, test } from "vite-plus/test";
import { startTellingNetwork } from "./tell-network";

type Answer = Either<unknown, NetworkStatus>;

/** A read that answers only when `answer` is called. */
function deferredRead() {
  const pending: { resolve?: (value: Answer) => void } = {};
  function read(): Promise<Answer> {
    return new Promise<Answer>((resolve) => {
      pending.resolve = resolve;
    });
  }
  function answer(value: Answer) {
    pending.resolve?.(value);
  }
  return { read, answer };
}

function changed(detail: unknown) {
  const event = new Event(NETWORK_CHANGED_EVENT);
  Object.defineProperty(event, "detail", { value: detail });
  return event;
}

/** Lets pending promise callbacks run. */
function settle() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("startTellingNetwork", () => {
  test("a browser tells the backend it is not on mobile data, once, and never reads", async () => {
    const told: unknown[] = [];
    let reads = 0;
    startTellingNetwork({
      shell: "browser",
      read: () => {
        reads += 1;
        return Promise.resolve([null, { mobileData: true }]);
      },
      tell: (status) => told.push(status),
      page: new EventTarget(),
    });
    await settle();
    expect(told).toEqual([{ mobileData: false }]);
    expect(reads).toBe(0);
  });

  test("a phone tells the answer to its read", async () => {
    const told: unknown[] = [];
    const read = deferredRead();
    startTellingNetwork({
      shell: "phone",
      read: read.read,
      tell: (status) => told.push(status),
      page: new EventTarget(),
    });
    read.answer([null, { mobileData: true }]);
    await settle();
    expect(told).toEqual([{ mobileData: true }]);
  });

  test("a phone whose read fails is assumed to be on mobile data", async () => {
    const told: unknown[] = [];
    startTellingNetwork({
      shell: "phone",
      read: () => Promise.reject(new Error("no plugin")),
      tell: (status) => told.push(status),
      page: new EventTarget(),
    });
    await settle();
    expect(told).toEqual([{ mobileData: true }]);
  });

  test("a phone whose read answers a failure is assumed to be on mobile data", async () => {
    const told: unknown[] = [];
    startTellingNetwork({
      shell: "phone",
      read: () => Promise.resolve([{ code: "TIMEOUT" }, null]),
      tell: (status) => told.push(status),
      page: new EventTarget(),
    });
    await settle();
    expect(told).toEqual([{ mobileData: true }]);
  });

  test("a change reported on the page is told, and the page event wins over a later read", async () => {
    const told: unknown[] = [];
    const page = new EventTarget();
    const read = deferredRead();
    startTellingNetwork({
      shell: "phone",
      read: read.read,
      tell: (status) => told.push(status),
      page,
    });
    page.dispatchEvent(changed({ mobileData: false }));
    read.answer([null, { mobileData: true }]);
    await settle();
    expect(told).toEqual([{ mobileData: false }]);
  });

  test("a failed read after a change does not tell mobile data", async () => {
    const told: unknown[] = [];
    const page = new EventTarget();
    let fail: () => void = () => {};
    startTellingNetwork({
      shell: "phone",
      read: () =>
        new Promise((_resolve, reject) => {
          fail = () => reject(new Error("late"));
        }),
      tell: (status) => told.push(status),
      page,
    });
    page.dispatchEvent(changed({ mobileData: false }));
    fail();
    await settle();
    expect(told).toEqual([{ mobileData: false }]);
  });

  test("a malformed change is ignored", async () => {
    const told: unknown[] = [];
    const page = new EventTarget();
    const read = deferredRead();
    startTellingNetwork({
      shell: "phone",
      read: read.read,
      tell: (status) => told.push(status),
      page,
    });
    page.dispatchEvent(changed(undefined));
    page.dispatchEvent(changed("wifi"));
    page.dispatchEvent(changed({ mobileData: "yes" }));
    read.answer([null, { mobileData: false }]);
    await settle();
    expect(told).toEqual([{ mobileData: false }]);
  });

  test("the stop function ends listening and stops a late answer", async () => {
    const told: unknown[] = [];
    const page = new EventTarget();
    const read = deferredRead();
    const stop = startTellingNetwork({
      shell: "phone",
      read: read.read,
      tell: (status) => told.push(status),
      page,
    });
    stop();
    page.dispatchEvent(changed({ mobileData: false }));
    read.answer([null, { mobileData: true }]);
    await settle();
    expect(told).toEqual([]);
  });
});
