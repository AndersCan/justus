import type { ShrinkVideoArgs } from "@justus/core";
import { expect, test } from "vite-plus/test";
import { createAddVideo } from "./create-add-video";
import { createPhoneHost } from "./phone-host";
import { madeCopy, phoneClip, settle } from "./testing-add-video";
import { videoRowsOf } from "./video-rows";

/** Answers travel as text, as they do between the page and the phone. */
const LOST = JSON.stringify([{ code: "TRANSPORT_ERROR" }, null]);

function answerOf(result: object): string {
  return JSON.stringify([null, result]);
}

interface PhoneJob {
  id: string;
  answer: (value: string) => void;
}

interface Call {
  name: string;
  id: string;
}

/** The rules of `VideoHostPlugins.swift` and `VideoHost.kt`: one job at a time, taken up when the page asks for it again. */
function fakePhone(ids: string[]) {
  const events: string[] = [];
  let running: PhoneJob | undefined;
  let isConnected = true;
  /** Calls whose answer the page has not had. */
  let open: ((value: string) => void)[] = [];
  let sleepers: (() => void)[] = [];

  function shrink(job: PhoneJob) {
    if (running && running.id !== job.id) {
      events.push(`busy ${job.id}`);
      return job.answer(answerOf({ error: "busy" }));
    }
    const step = running ? "take up" : "start";
    events.push(`${step} ${job.id}`);
    running = job;
  }

  function stop(id: string) {
    events.push(`stop ${id}`);
    if (running?.id === id) {
      end({ error: "cancelled" });
    }
  }

  function end(result: object) {
    const job = running;
    running = undefined;
    job?.answer(answerOf(result));
  }

  function invoke(call: Call): Promise<string> {
    if (call.name === "media.takeSharedVideos") {
      return Promise.resolve(answerOf({ items: ids.map((id) => phoneClip(id)) }));
    }
    if (!isConnected) {
      return Promise.resolve(LOST);
    }
    return new Promise((resolve) => {
      open.push(resolve);
      if (call.name === "media.shrinkVideo") {
        return shrink({ id: call.id, answer: resolve });
      }
      if (call.name === "media.cancelVideo") {
        stop(call.id);
      }
      resolve(answerOf({}));
    });
  }

  return {
    events,
    invoke,
    wait: () => new Promise<void>((resolve) => void sleepers.push(resolve)),
    /** The page's connection is gone; the job goes on. */
    async disconnect() {
      isConnected = false;
      for (const answer of open) {
        answer(LOST);
      }
      open = [];
      await settle();
    },
    /** A second passes for everything that waits. */
    async tick() {
      const due = sleepers;
      sleepers = [];
      for (const wake of due) {
        wake();
      }
      await settle();
    },
    async reconnect() {
      isConnected = true;
      await this.tick();
    },
    async finish() {
      end(running ? madeCopy(running.id) : {});
      await settle();
    },
  };
}

async function addOnPhone(ids: string[]) {
  const phone = fakePhone(ids);
  const addVideo = createAddVideo({
    host: createPhoneHost({
      async invoke(envelope) {
        const { id = "" }: Partial<ShrinkVideoArgs> = envelope.args;
        return JSON.parse(await phone.invoke({ name: envelope.event, id }));
      },
      album: {
        addVideo: () => Promise.resolve([null, { id: "entry" }]),
        cancelAddVideo: () => Promise.resolve([null, { cancelled: true }]),
      },
      page: new EventTarget(),
      wait: phone.wait,
    }),
    marker: { write: () => {}, reportClosed: () => Promise.resolve() },
    createId: () => "job",
    readAlbums: () => Promise.resolve([]),
    cancelAddVideo: () => Promise.resolve(),
    isInAlbum: () => false,
    takeBackDelete: () => {},
    canAddTo: () => true,
    removeFromAlbum: () => Promise.resolve(),
    // The cleanup gives up on a stopped job at once.
    wait: () => Promise.resolve(),
    log: () => {},
  });
  await addVideo.pick({ folderId: "home", limit: 50, shared: ["batch"] });
  await settle();
  function lines() {
    return videoRowsOf(addVideo.actor.snapshot()).map(({ id, state, reason = "" }) =>
      `${id} ${state} ${reason}`.trim(),
    );
  }
  return { phone, addVideo, lines };
}

test("a lost connection takes up the job that ran on, and every video is added", async () => {
  const { phone, lines } = await addOnPhone(["a", "b", "c"]);
  await phone.disconnect();
  await phone.tick();
  expect(lines()).toEqual(["a shrinking", "b waiting", "c waiting"]);
  await phone.reconnect();
  await phone.finish();
  await phone.finish();
  await phone.finish();
  expect([lines(), phone.events]).toEqual([
    ["a added", "b added", "c added"],
    ["start a", "take up a", "start b", "start c"],
  ]);
});

test("a job that ended while the connection was away is done again", async () => {
  const { phone, lines } = await addOnPhone(["a"]);
  await phone.disconnect();
  await phone.finish();
  await phone.reconnect();
  await phone.finish();
  expect([lines(), phone.events]).toEqual([["a added"], ["start a", "start a"]]);
});

test("cancelled without a connection: the next video starts once the phone has heard it", async () => {
  const { phone, addVideo, lines } = await addOnPhone(["a", "b"]);
  await phone.disconnect();
  addVideo.cancel("a");
  await phone.tick();
  expect([lines(), phone.events]).toEqual([["a notAdded cancelled", "b shrinking"], ["start a"]]);
  await phone.reconnect();
  await phone.finish();
  expect([lines(), phone.events]).toEqual([
    ["a notAdded cancelled", "b added"],
    ["start a", "stop a", "start b"],
  ]);
});
