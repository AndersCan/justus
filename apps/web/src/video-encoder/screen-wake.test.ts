import { describe, expect, it } from "vite-plus/test";
import { keepScreenAwake, type ScreenWakeOptions } from "./screen-wake";

const flush = () => new Promise<void>((done) => setTimeout(done, 0));

function fakePage() {
  const listeners = new Set<() => void>();
  const doc = {
    visibilityState: "visible",
    addEventListener: (_type: string, listener: () => void) => {
      listeners.add(listener);
    },
    removeEventListener: (_type: string, listener: () => void) => {
      listeners.delete(listener);
    },
  };
  const fire = () => {
    for (const listener of [...listeners]) listener();
  };
  return { doc, listeners, fire, options: doc as unknown as ScreenWakeOptions["page"] };
}

function fakeWakeLock(refuse = false) {
  const requests: string[] = [];
  const released: number[] = [];
  let count = 0;
  const lock = {
    request: async (type: string) => {
      requests.push(type);
      if (refuse) throw new DOMException("denied", "NotAllowedError");
      const index = count;
      count += 1;
      return {
        release: async () => {
          released.push(index);
        },
      };
    },
  };
  return { requests, released, wakeLock: lock as unknown as ScreenWakeOptions["wakeLock"] };
}

describe("keepScreenAwake", () => {
  it("takes a screen lock when it starts", async () => {
    const wake = fakeWakeLock();
    const page = fakePage();
    keepScreenAwake({ wakeLock: wake.wakeLock, page: page.options });
    await flush();
    expect(wake.requests).toEqual(["screen"]);
  });

  it("releases the lock and stops listening when the answered function is called", async () => {
    const wake = fakeWakeLock();
    const page = fakePage();
    const letSleep = keepScreenAwake({ wakeLock: wake.wakeLock, page: page.options });
    await flush();
    letSleep();
    await flush();
    expect(wake.released).toEqual([0]);
    expect(page.listeners.size).toBe(0);
  });

  it("takes the lock again when the page becomes visible, not when hidden", async () => {
    const wake = fakeWakeLock();
    const page = fakePage();
    keepScreenAwake({ wakeLock: wake.wakeLock, page: page.options });
    await flush();
    page.doc.visibilityState = "hidden";
    page.fire();
    await flush();
    expect(wake.requests).toHaveLength(1);
    page.doc.visibilityState = "visible";
    page.fire();
    await flush();
    expect(wake.requests).toHaveLength(2);
  });

  it("a refused lock never throws", async () => {
    const wake = fakeWakeLock(true);
    const page = fakePage();
    let letSleep: () => void = () => undefined;
    expect(() => {
      letSleep = keepScreenAwake({ wakeLock: wake.wakeLock, page: page.options });
    }).not.toThrow();
    await flush();
    expect(() => letSleep()).not.toThrow();
    expect(wake.released).toEqual([]);
  });

  it("asks again at a tap after the browser refused, and not once it has the lock", async () => {
    let isTapped = false;
    let requests = 0;
    const wakeLock = {
      request: async () => {
        requests += 1;
        if (!isTapped) throw new DOMException("no tap yet", "NotAllowedError");
        return { release: async () => undefined };
      },
    } as unknown as ScreenWakeOptions["wakeLock"];
    const page = new EventTarget() as unknown as ScreenWakeOptions["page"] & EventTarget;
    keepScreenAwake({ wakeLock, page });
    await flush();
    isTapped = true;
    page.dispatchEvent(new Event("click"));
    await flush();
    page.dispatchEvent(new Event("click"));
    await flush();
    expect(requests).toBe(2);
  });

  it("works where the browser has no wake lock", async () => {
    const page = fakePage();
    const letSleep = keepScreenAwake({ wakeLock: undefined, page: page.options });
    await flush();
    expect(() => letSleep()).not.toThrow();
  });

  it("releases a lock that arrives after the function was called", async () => {
    const released: string[] = [];
    let grant: (lock: { release: () => Promise<void> }) => void = () => undefined;
    const wakeLock = {
      request: () =>
        new Promise((done) => {
          grant = done;
        }),
    } as unknown as ScreenWakeOptions["wakeLock"];
    const page = fakePage();
    const letSleep = keepScreenAwake({ wakeLock, page: page.options });
    letSleep();
    grant({
      release: async () => {
        released.push("late");
      },
    });
    await flush();
    expect(released).toEqual(["late"]);
  });
});
