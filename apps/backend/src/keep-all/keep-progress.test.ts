import type { DownloadProgress } from "@justus/core";
import { describe, expect, it } from "vite-plus/test";
import { createKeepProgress, type PartRead } from "./keep-progress";

type Task = { at: number; task: () => void; cancelled: boolean };
type Ask = { resolve(here: number): void; reject(error: Error): void };
interface PartOfOptions {
  photoId: string;
  bytes: number;
  next?: readonly string[];
}

/** A progress meter on a fake clock. `answer` settles the oldest look that waits for its drive. */
function setup() {
  let now = 0;
  const tasks: Task[] = [];
  const pushed: DownloadProgress[] = [];
  const looked: PartRead[] = [];
  const waiting: Ask[] = [];
  const keep = createKeepProgress({
    now: () => now,
    schedule(task, delayMs) {
      const entry: Task = { at: now + delayMs, task, cancelled: false };
      tasks.push(entry);
      return () => {
        entry.cancelled = true;
      };
    },
    onProgress: (progress) => pushed.push(progress),
  });

  function partOf(folderId: string, options: PartOfOptions): PartRead {
    const part: PartRead = {
      folderId,
      photoId: options.photoId,
      bytes: options.bytes,
      next: options.next ?? [],
      bytesHere: () =>
        new Promise<number>((resolve, reject) => {
          looked.push(part);
          waiting.push({ resolve, reject });
        }),
    };
    return part;
  }

  function takeDue(end: number): Task | undefined {
    let next: Task | undefined;
    for (const entry of tasks) {
      const isDue = !entry.cancelled && entry.at <= end;
      const isEarlier = next === undefined || entry.at < next.at;
      if (isDue && isEarlier) next = entry;
    }
    if (next) tasks.splice(tasks.indexOf(next), 1);
    return next;
  }

  function advance(durationMs: number): void {
    const end = now + durationMs;
    let due = takeDue(end);
    while (due) {
      now = due.at;
      due.task();
      due = takeDue(end);
    }
    now = end;
  }

  async function settle(): Promise<void> {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }

  async function answer(here: number): Promise<void> {
    const ask = waiting.shift();
    if (!ask) throw new Error("no look waits");
    ask.resolve(here);
    await settle();
  }

  async function rejectNext(): Promise<void> {
    const ask = waiting.shift();
    if (!ask) throw new Error("no look waits");
    ask.reject(new Error("drive gone"));
    await settle();
  }

  return { keep, pushed, looked, partOf, advance, answer, rejectNext };
}

describe("createKeepProgress", () => {
  it("looks at once on the first read of an album", async () => {
    const harness = setup();
    harness.keep.read(harness.partOf("a", { photoId: "p1", bytes: 1000 }));
    expect(harness.looked).toHaveLength(1);
    await harness.answer(400);
    expect(harness.pushed).toEqual([
      { folderId: "a", photoId: "p1", bytesHere: 400, bytes: 1000, next: [] },
    ]);
  });

  it("looks at once for a read a second after the last look began", async () => {
    const harness = setup();
    harness.keep.read(harness.partOf("a", { photoId: "p1", bytes: 1000 }));
    await harness.answer(100);
    harness.advance(1000);
    harness.keep.read(harness.partOf("a", { photoId: "p1", bytes: 1000 }));
    expect(harness.looked).toHaveLength(2);
  });

  it("looks once a second after the last look began, and asks the latest part", async () => {
    const harness = setup();
    harness.keep.read(harness.partOf("a", { photoId: "p1", bytes: 1000 }));
    await harness.answer(100);
    harness.advance(100);
    harness.keep.read(harness.partOf("a", { photoId: "p2", bytes: 2000 }));
    const latest = harness.partOf("a", { photoId: "p3", bytes: 3000 });
    harness.advance(100);
    harness.keep.read(latest);
    harness.advance(799);
    expect(harness.looked).toHaveLength(1);
    harness.advance(1);
    expect(harness.looked).toHaveLength(2);
    expect(harness.looked[1]).toBe(latest);
  });

  it("never looks beside a look that waits, and follows by the same times once it is over", async () => {
    const harness = setup();
    harness.keep.read(harness.partOf("a", { photoId: "p1", bytes: 1000 }));
    harness.advance(300);
    const later = harness.partOf("a", { photoId: "p2", bytes: 2000 });
    harness.keep.read(later);
    harness.advance(2000);
    expect(harness.looked).toHaveLength(1);
    await harness.answer(500);
    expect(harness.looked).toHaveLength(2);
    expect(harness.looked[1]).toBe(later);
  });

  it("does nothing when no read came since the last look", async () => {
    const harness = setup();
    harness.keep.read(harness.partOf("a", { photoId: "p1", bytes: 1000 }));
    await harness.answer(100);
    harness.advance(5000);
    expect(harness.looked).toHaveLength(1);
    expect(harness.pushed).toHaveLength(1);
  });

  it("pushes what is here, at most the file size, with a new next array", async () => {
    const harness = setup();
    const next = ["p2", "p3"];
    harness.keep.read(harness.partOf("a", { photoId: "p1", bytes: 1000, next }));
    await harness.answer(5000);
    expect(harness.pushed).toEqual([
      { folderId: "a", photoId: "p1", bytesHere: 1000, bytes: 1000, next: ["p2", "p3"] },
    ]);
    expect(harness.pushed[0]?.next).not.toBe(next);
  });

  it("never pushes less than the last push for the same photo", async () => {
    const harness = setup();
    harness.keep.read(harness.partOf("a", { photoId: "p1", bytes: 1000 }));
    await harness.answer(600);
    harness.advance(1000);
    harness.keep.read(harness.partOf("a", { photoId: "p1", bytes: 1000 }));
    await harness.answer(300);
    expect(harness.pushed.map((progress) => progress.bytesHere)).toEqual([600, 600]);
  });

  it("pushes nothing when bytesHere rejects or the file is empty", async () => {
    const harness = setup();
    harness.keep.read(harness.partOf("a", { photoId: "p1", bytes: 0 }));
    await harness.answer(0);
    harness.advance(1000);
    harness.keep.read(harness.partOf("a", { photoId: "p2", bytes: 1000 }));
    await harness.rejectNext();
    expect(harness.pushed).toEqual([]);
  });

  it("cancels the timer on stop, and pushes nothing from a look under way", async () => {
    const harness = setup();
    harness.keep.read(harness.partOf("a", { photoId: "p1", bytes: 1000 }));
    harness.keep.read(harness.partOf("a", { photoId: "p2", bytes: 1000 }));
    harness.keep.stop();
    harness.advance(2000);
    expect(harness.looked).toHaveLength(1);
    await harness.answer(500);
    expect(harness.pushed).toEqual([]);
  });

  it("keeps each album on its own", async () => {
    const harness = setup();
    harness.keep.read(harness.partOf("a", { photoId: "p1", bytes: 1000 }));
    harness.keep.read(harness.partOf("b", { photoId: "p2", bytes: 1000 }));
    expect(harness.looked).toHaveLength(2);
    await harness.answer(100);
    await harness.answer(200);
    expect(harness.pushed.map((progress) => progress.folderId)).toEqual(["a", "b"]);
  });
});
