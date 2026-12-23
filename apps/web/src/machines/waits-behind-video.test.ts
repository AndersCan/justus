/** The page's real calls, answered late: the backend writes a video first, and these stand in line behind it. */
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import type { JoinRequest } from "@justus/core";
import { gateway } from "../gateway";
import { galleryMachine } from "./gallery-machine";
import { peopleMachine } from "./people-machine";
import { requestsMachine } from "./requests-machine";

const VIDEO_WRITE_MS = 60_000;

/** A backend that answers every call once the video is written. */
vi.mock("../transport", () => {
  type Listener = (message: { header: object }) => void;
  const listeners: Listener[] = [];
  return {
    getTransport: () => ({
      subscribe: (listener: Listener) => listeners.push(listener),
      send: (_type: string, header: { event: string }) => {
        const result = header.event === "photos.remove" ? { id: "p1" } : { ok: true };
        const answer = { header: { ...header, type: "INVOKE_RESPONSE", result } };
        setTimeout(() => listeners.forEach((listener) => listener(answer)), VIDEO_WRITE_MS);
      },
    }),
  };
});

const ev = (type: string, payload?: unknown) => ({ type, payload }) as never;
const member = { folderId: "f1", memberKey: "k1", name: "Ben" };

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

async function galleryRemoving() {
  const list = vi.fn(async () => [null, { photos: [{ id: "p1", folderId: "f1" }] }]);
  const actor = galleryMachine.create({ gateway: { ...gateway, list } as never });
  actor.send(ev("LOAD"));
  await vi.advanceTimersByTimeAsync(0);
  actor.send(ev("REMOVE", { id: "p1", folderId: "f1" }));
  return { actor, list };
}

test("a deleted photo does not come back while a video is written", async () => {
  const { actor } = await galleryRemoving();
  await vi.advanceTimersByTimeAsync(VIDEO_WRITE_MS - 1);
  expect(actor.snapshot().path[0]).toBe("removingPhoto");
  await vi.advanceTimersByTimeAsync(1);
  expect(actor.snapshot().path[0]).toBe("showingPhotos");
  expect(actor.snapshot().context).toMatchObject({ photos: [], error: null });
});

test("a change that arrives while a delete waits is loaded after it", async () => {
  const { actor, list } = await galleryRemoving();
  actor.send(ev("LOAD"));
  expect(list).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(VIDEO_WRITE_MS);
  expect(list).toHaveBeenCalledTimes(2);
});

test.each([
  ["REMOVE_MEMBER", member],
  ["LET_VIEWER_ADD_PHOTOS", member],
  ["MAKE_VIEWER", member],
  ["PUT_ASK_AWAY", { ...member, askedAt: 1 }],
])("%s stays at work until the video is written, then ends well", async (type, payload) => {
  const actor = peopleMachine.create({ gateway });
  actor.send(ev("OPEN"));
  const open = actor.snapshot().path[0];
  actor.send(ev(type, payload));
  const working = actor.snapshot().path[0];
  expect(working).not.toBe(open);
  await vi.advanceTimersByTimeAsync(VIDEO_WRITE_MS - 1);
  expect(actor.snapshot().path[0]).toBe(working);
  await vi.advanceTimersByTimeAsync(1);
  expect(actor.snapshot().path[0]).not.toBe(working);
  expect(actor.snapshot().context.error).toBeNull();
});

test.each([true, false])(
  "an answer (%s) to a join request waits for the video",
  async (approve) => {
    const request = { folderId: "f1", requesterKey: "k1", requesterName: "Ben" } as JoinRequest;
    const requests = vi.fn(async () => [null, { requests: [request] }]);
    const actor = requestsMachine.create({ gateway: { ...gateway, requests } as never });
    actor.send(ev("REFRESH"));
    await vi.advanceTimersByTimeAsync(0);
    actor.send(ev("RESPOND", { folderId: "f1", requesterKey: "k1", approve, role: "member" }));
    await vi.advanceTimersByTimeAsync(VIDEO_WRITE_MS - 1);
    expect(actor.snapshot().path[0]).toBe("sendingAnswer");
    await vi.advanceTimersByTimeAsync(1);
    expect(actor.snapshot().path[0]).not.toBe("couldNotSendAnswer");
    expect(actor.snapshot().context.error).toBeNull();
  },
);
