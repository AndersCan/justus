import { describe, expect, it } from "vite-plus/test";
import { createPacer } from "./pacer.ts";

/** A clock the test moves by hand, and a scheduler that runs tasks when the clock reaches them. */
function fakeLink(kbitPerSecond: number) {
  let time = 0;
  const pending: Array<{ at: number; task: () => void }> = [];
  const pacer = createPacer({
    kbitPerSecond,
    now: () => time,
    schedule: (task, { ms }) => pending.push({ at: time + ms, task }),
  });
  /** Moves the clock to `until`, running each scheduled task at its own time on the way. */
  function advanceTo(until: number): void {
    for (;;) {
      pending.sort((a, b) => a.at - b.at);
      const next = pending[0];
      if (next === undefined || next.at > until) break;
      pending.shift();
      time = next.at;
      next.task();
    }
    time = until;
  }
  return { pacer, advanceTo, setTime: (when: number) => (time = when) };
}

describe("createPacer", () => {
  it("delivers a chunk when the link has finished carrying it, not when it starts", () => {
    const link = fakeLink(8); // 8 kbit/s = 1 byte per ms
    const delivered: string[] = [];
    link.pacer.send({ bytes: 100, deliver: () => delivered.push("a") });
    link.advanceTo(99);
    expect(delivered).toEqual([]);
    link.advanceTo(100);
    expect(delivered).toEqual(["a"]);
  });

  it("carries chunks one after another at the rate", () => {
    const link = fakeLink(8);
    const times: Array<[string, number]> = [];
    link.pacer.send({ bytes: 100, deliver: () => times.push(["a", 100]) });
    link.pacer.send({ bytes: 50, deliver: () => times.push(["b", 150]) });
    link.advanceTo(1000);
    expect(times.map(([name]) => name)).toEqual(["a", "b"]);
  });

  it("does not slow a lone chunk sent after the link was idle", () => {
    const link = fakeLink(8);
    const delivered: number[] = [];
    link.setTime(1000);
    link.pacer.send({ bytes: 10, deliver: () => delivered.push(1) });
    link.advanceTo(1009);
    expect(delivered).toEqual([]);
    link.advanceTo(1010);
    expect(delivered).toEqual([1]);
  });

  it("shares one rate between two senders on the same link", () => {
    const link = fakeLink(8);
    const order: string[] = [];
    link.pacer.send({ bytes: 100, deliver: () => order.push("first-conn") });
    link.pacer.send({ bytes: 100, deliver: () => order.push("second-conn") });
    link.advanceTo(199);
    expect(order).toEqual(["first-conn"]);
    link.advanceTo(200);
    expect(order).toEqual(["first-conn", "second-conn"]);
  });

  it("keeps a zero-byte end in order after the data before it", () => {
    const link = fakeLink(8);
    const order: string[] = [];
    link.pacer.send({ bytes: 100, deliver: () => order.push("data") });
    link.pacer.send({ bytes: 0, deliver: () => order.push("end") });
    link.advanceTo(100);
    expect(order).toEqual(["data", "end"]);
  });
});
