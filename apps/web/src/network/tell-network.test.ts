import type { Either } from "@ekrooh/bare/core";
import { NETWORK_CHANGED_EVENT, type NetworkStatus } from "@justus/core";
import { describe, expect, test } from "vite-plus/test";
import { startTellingNetwork } from "./tell-network";

type Answer = Either<unknown, NetworkStatus>;

/** Reads that answer or fail only when the test says so, in the order they were asked. */
function queuedReads() {
  const asked: { resolve: (value: Answer) => void; reject: (error: unknown) => void }[] = [];
  function read(): Promise<Answer> {
    return new Promise<Answer>((resolve, reject) => {
      asked.push({ resolve, reject });
    });
  }
  return {
    read,
    count: () => asked.length,
    answer(index: number, value: Answer) {
      asked[index]?.resolve(value);
    },
    fail(index: number) {
      asked[index]?.reject(new Error("failed"));
    },
  };
}

/** A document whose `visibilityState` the test sets. */
function fakeDocument() {
  const state: { visibilityState: DocumentVisibilityState } = { visibilityState: "visible" };
  return Object.assign(new EventTarget(), state);
}

function showPage(
  phoneDocument: ReturnType<typeof fakeDocument>,
  visibilityState: DocumentVisibilityState,
) {
  phoneDocument.visibilityState = visibilityState;
  phoneDocument.dispatchEvent(new Event("visibilitychange"));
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
      document: fakeDocument(),
    });
    await settle();
    expect(told).toEqual([{ mobileData: false }]);
    expect(reads).toBe(0);
  });

  test("a phone tells the answer to its read", async () => {
    const told: unknown[] = [];
    const reads = queuedReads();
    startTellingNetwork({
      shell: "phone",
      read: reads.read,
      tell: (status) => told.push(status),
      page: new EventTarget(),
      document: fakeDocument(),
    });
    reads.answer(0, [null, { mobileData: true }]);
    await settle();
    expect(told).toEqual([{ mobileData: true }]);
  });

  test("a phone asks once when the page loads", async () => {
    const reads = queuedReads();
    startTellingNetwork({
      shell: "phone",
      read: reads.read,
      tell: () => {},
      page: new EventTarget(),
      document: fakeDocument(),
    });
    await settle();
    expect(reads.count()).toBe(1);
  });

  test("a phone whose read fails is assumed to be on mobile data", async () => {
    const told: unknown[] = [];
    startTellingNetwork({
      shell: "phone",
      read: () => Promise.reject(new Error("no plugin")),
      tell: (status) => told.push(status),
      page: new EventTarget(),
      document: fakeDocument(),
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
      document: fakeDocument(),
    });
    await settle();
    expect(told).toEqual([{ mobileData: true }]);
  });

  test("the page becoming visible asks again and tells the answer, same value or not", async () => {
    const told: unknown[] = [];
    const reads = queuedReads();
    const phoneDocument = fakeDocument();
    startTellingNetwork({
      shell: "phone",
      read: reads.read,
      tell: (status) => told.push(status),
      page: new EventTarget(),
      document: phoneDocument,
    });
    reads.answer(0, [null, { mobileData: true }]);
    await settle();
    showPage(phoneDocument, "hidden");
    showPage(phoneDocument, "visible");
    reads.answer(1, [null, { mobileData: true }]);
    await settle();
    expect(reads.count()).toBe(2);
    expect(told).toEqual([{ mobileData: true }, { mobileData: true }]);
  });

  test("the page becoming hidden does not ask", async () => {
    const reads = queuedReads();
    const phoneDocument = fakeDocument();
    startTellingNetwork({
      shell: "phone",
      read: reads.read,
      tell: () => {},
      page: new EventTarget(),
      document: phoneDocument,
    });
    showPage(phoneDocument, "hidden");
    await settle();
    expect(reads.count()).toBe(1);
  });

  test("a later read that fails after an answer is known tells nothing", async () => {
    const told: unknown[] = [];
    const reads = queuedReads();
    const phoneDocument = fakeDocument();
    startTellingNetwork({
      shell: "phone",
      read: reads.read,
      tell: (status) => told.push(status),
      page: new EventTarget(),
      document: phoneDocument,
    });
    reads.answer(0, [null, { mobileData: false }]);
    await settle();
    showPage(phoneDocument, "visible");
    reads.fail(1);
    await settle();
    expect(told).toEqual([{ mobileData: false }]);
  });

  test("a change on the page wins over a read under way, and a read started after it is told", async () => {
    const told: unknown[] = [];
    const page = new EventTarget();
    const reads = queuedReads();
    const phoneDocument = fakeDocument();
    startTellingNetwork({
      shell: "phone",
      read: reads.read,
      tell: (status) => told.push(status),
      page,
      document: phoneDocument,
    });
    page.dispatchEvent(changed({ mobileData: false }));
    reads.answer(0, [null, { mobileData: true }]);
    await settle();
    showPage(phoneDocument, "visible");
    reads.answer(1, [null, { mobileData: true }]);
    await settle();
    expect(told).toEqual([{ mobileData: false }, { mobileData: true }]);
  });

  test("of two reads under way only the newest answer counts", async () => {
    const told: unknown[] = [];
    const reads = queuedReads();
    const phoneDocument = fakeDocument();
    startTellingNetwork({
      shell: "phone",
      read: reads.read,
      tell: (status) => told.push(status),
      page: new EventTarget(),
      document: phoneDocument,
    });
    showPage(phoneDocument, "visible");
    reads.answer(1, [null, { mobileData: false }]);
    reads.answer(0, [null, { mobileData: true }]);
    await settle();
    expect(told).toEqual([{ mobileData: false }]);
  });

  test("a newest read that fails with nothing known is assumed on mobile data, and an older answer is dropped", async () => {
    const told: unknown[] = [];
    const reads = queuedReads();
    const phoneDocument = fakeDocument();
    startTellingNetwork({
      shell: "phone",
      read: reads.read,
      tell: (status) => told.push(status),
      page: new EventTarget(),
      document: phoneDocument,
    });
    showPage(phoneDocument, "visible");
    reads.fail(1);
    reads.answer(0, [null, { mobileData: false }]);
    await settle();
    expect(told).toEqual([{ mobileData: true }]);
  });

  test("a change reported on the page is told, and the page event wins over a later read", async () => {
    const told: unknown[] = [];
    const page = new EventTarget();
    const reads = queuedReads();
    startTellingNetwork({
      shell: "phone",
      read: reads.read,
      tell: (status) => told.push(status),
      page,
      document: fakeDocument(),
    });
    page.dispatchEvent(changed({ mobileData: false }));
    reads.answer(0, [null, { mobileData: true }]);
    await settle();
    expect(told).toEqual([{ mobileData: false }]);
  });

  test("a failed read after a change does not tell mobile data", async () => {
    const told: unknown[] = [];
    const page = new EventTarget();
    const reads = queuedReads();
    startTellingNetwork({
      shell: "phone",
      read: reads.read,
      tell: (status) => told.push(status),
      page,
      document: fakeDocument(),
    });
    page.dispatchEvent(changed({ mobileData: false }));
    reads.fail(0);
    await settle();
    expect(told).toEqual([{ mobileData: false }]);
  });

  test("a malformed change is ignored", async () => {
    const told: unknown[] = [];
    const page = new EventTarget();
    const reads = queuedReads();
    startTellingNetwork({
      shell: "phone",
      read: reads.read,
      tell: (status) => told.push(status),
      page,
      document: fakeDocument(),
    });
    page.dispatchEvent(changed(undefined));
    page.dispatchEvent(changed("wifi"));
    page.dispatchEvent(changed({ mobileData: "yes" }));
    reads.answer(0, [null, { mobileData: false }]);
    await settle();
    expect(told).toEqual([{ mobileData: false }]);
  });

  test("the stop function ends reads, telling, and both listeners", async () => {
    const told: unknown[] = [];
    const page = new EventTarget();
    const reads = queuedReads();
    const phoneDocument = fakeDocument();
    const stop = startTellingNetwork({
      shell: "phone",
      read: reads.read,
      tell: (status) => told.push(status),
      page,
      document: phoneDocument,
    });
    stop();
    showPage(phoneDocument, "visible");
    page.dispatchEvent(changed({ mobileData: false }));
    reads.answer(0, [null, { mobileData: true }]);
    await settle();
    expect(reads.count()).toBe(1);
    expect(told).toEqual([]);
  });
});
