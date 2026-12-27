import { recordRuns } from "@mantaq/inspect/record";
import type { Photo } from "@justus/core";
import { expect, test, vi } from "vite-plus/test";
import { type AddSource, batchOf, photoAddMachine, type PhotoAddPort } from "./photo-add-machine";

const make = recordRuns(photoAddMachine);

type Answer = Awaited<ReturnType<PhotoAddPort["add"]>>;

/** The app's own server: it answers one add at a time, when the test says so. */
function server() {
  const asked: string[] = [];
  const answers: ((answer: Answer) => void)[] = [];
  const gateway: PhotoAddPort = {
    addOriginal: () => Promise.reject(new Error("no Originals album here")),
    uploadOriginal: () => Promise.reject(new Error("no Originals album here")),
    add: (path) => {
      asked.push(path);
      return new Promise((resolve) => answers.push(resolve));
    },
    upload: () => Promise.resolve([new Error("no browser files here"), null]),
  };
  /** Answers the add that runs now, once it was asked for. */
  async function answer(count: number, reply: Answer) {
    await vi.waitFor(() => expect(answers).toHaveLength(count));
    answers[count - 1]?.(reply);
  }
  return { asked, gateway, answer };
}

function photo(id: string, folderId = "trip"): Photo {
  return {
    id,
    folderId,
    url: `/photos/${id}`,
    name: `${id}.jpg`,
    mime: "image/jpeg",
    size: 1,
    addedAt: 0,
    member: { key: "m1", name: "Anna" },
  };
}

function picked(...ids: string[]): AddSource[] {
  return ids.map((id) => ({ kind: "path", path: `/${id}.jpg`, name: `${id}.jpg` }));
}

function pick(folderId: string, ...ids: string[]) {
  return {
    type: "ADD_MANY",
    payload: { sources: picked(...ids), folderId, via: "library" },
  } as const;
}

test("Anna picks two photos, both go in, and the summary shows", async () => {
  const { gateway, answer } = server();
  const actor = make.create({ gateway });
  actor.send(pick("trip", "beach", "picnic"));
  await answer(1, [null, photo("picnic")]);
  await answer(2, [null, photo("beach")]);
  await vi.waitFor(() => expect(actor.state.name).toBe("noPhotosToAdd"));
  expect(batchOf(actor.snapshot(), "trip")).toMatchObject({ total: 2, added: 2, running: false });
});

test("Anna picks more while the first photo goes in, and they join the count", async () => {
  const { gateway, answer, asked } = server();
  const actor = make.create({ gateway });
  actor.send(pick("trip", "beach"));
  actor.send(pick("trip", "picnic"));
  expect(batchOf(actor.snapshot(), "trip")).toMatchObject({ total: 2, done: 0, running: true });
  await answer(1, [null, photo("beach")]);
  await answer(2, [null, photo("picnic")]);
  await vi.waitFor(() => expect(actor.state.name).toBe("noPhotosToAdd"));
  expect(asked).toEqual(["/beach.jpg", "/picnic.jpg"]);
  expect(batchOf(actor.snapshot(), "trip")).toMatchObject({ total: 2, added: 2, running: false });
});

test("Anna presses Stop: the photo on its way still goes in, the rest stay out", async () => {
  const { gateway, answer, asked } = server();
  const actor = make.create({ gateway });
  actor.send(pick("trip", "wrong", "beach"));
  actor.send({ type: "STOP", payload: { folderId: "trip" } });
  await answer(1, [null, photo("beach")]);
  await vi.waitFor(() => expect(actor.state.name).toBe("noPhotosToAdd"));
  expect(asked).toEqual(["/beach.jpg"]);
  expect(batchOf(actor.snapshot(), "trip")).toMatchObject({ total: 1, added: 1, stopped: true });
});

test("Anna picks a photo for another album, and it waits its turn", async () => {
  const { gateway, answer } = server();
  const actor = make.create({ gateway });
  actor.send(pick("trip", "beach"));
  actor.send(pick("garden", "rose"));
  expect(batchOf(actor.snapshot(), "garden")).toMatchObject({ done: 0, running: true });
  await answer(1, [null, photo("beach")]);
  await answer(2, [null, photo("rose", "garden")]);
  await vi.waitFor(() => expect(actor.state.name).toBe("noPhotosToAdd"));
  expect(batchOf(actor.snapshot(), "garden")).toMatchObject({ added: 1, running: false });
});

test("one photo fails, and Retry adds it", async () => {
  const { gateway, answer } = server();
  const actor = make.create({ gateway });
  actor.send(pick("trip", "beach"));
  await answer(1, [new Error("no space") as never, null]);
  await vi.waitFor(() => expect(batchOf(actor.snapshot(), "trip")?.failed).toHaveLength(1));
  actor.send({ type: "RETRY_FAILED", payload: { folderId: "trip" } });
  await answer(2, [null, photo("beach")]);
  await vi.waitFor(() => expect(actor.state.name).toBe("noPhotosToAdd"));
  expect(batchOf(actor.snapshot(), "trip")).toMatchObject({ added: 1, failed: [], running: false });
});
