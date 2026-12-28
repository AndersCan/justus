import type { DeletedPhotoKept } from "@justus/core";
import { fileURLToPath } from "node:url";
import { expectAllStatesReached, expectNoDesignErrors, type InspectTarget } from "@mantaq/inspect";
import { recordRuns } from "@mantaq/inspect/record";
import { onOutput } from "@mantaq/sugar";
import { expect, test } from "vite-plus/test";
import {
  deletedPhotosMachine,
  type DeletedPhotosPort,
  deletedPhotosRead,
  deletedPhotosSaved,
  saveDeletedPhotos,
} from "./deleted-photos-machine";

const make = recordRuns(deletedPhotosMachine);
const beach: DeletedPhotoKept = { id: "beach", album: "Garden", isVideo: false, endsAt: 1 };
const duck: DeletedPhotoKept = { ...beach, id: "duck" };

interface HomeMacOptions {
  /** How many files its disk takes. */
  room: number;
}

function homeMac(options: HomeMacOptions) {
  const { room } = options;
  const asked: unknown[] = [];
  const told: unknown[] = [];
  const port: DeletedPhotosPort = {
    saveDeleted(ids) {
      asked.push(ids ?? "all");
      const wanted = ids?.length ?? 2;
      const saved = Math.min(room, wanted);
      return Promise.resolve([null, { saved, failed: wanted - saved }]);
    },
  };
  const actor = make.create({ port });
  onOutput(actor, (output) => {
    if (deletedPhotosSaved.is(output)) told.push(output.payload);
  });
  actor.send(deletedPhotosRead.create({ photos: [duck, beach] }));
  return { actor, asked, told };
}

test("Anders deleted a photo by mistake, and saves it from Home Mac", async () => {
  const { actor, asked, told } = homeMac({ room: 9 });
  actor.send(saveDeletedPhotos.create({ id: "beach" }));
  expect(actor.state.name).toBe("savingDeletedPhotos");
  await actor.settled();
  expect(asked).toEqual([["beach"]]);
  expect(told).toEqual([{ id: "beach", isAllSaved: true }]);
  expect(actor.state.name).toBe("listingDeletedPhotos");
  expect(actor.snapshot().context).toEqual({ photos: [duck, beach], saved: ["beach"] });
});

test("Anders saves all his deleted photos, and the disk of Home Mac is full halfway", async () => {
  const { actor, asked, told } = homeMac({ room: 1 });
  actor.send(saveDeletedPhotos.create({}));
  await actor.settled();
  expect(asked).toEqual(["all"]);
  expect(told).toEqual([{ isAllSaved: false }]);
  expect(actor.snapshot().context.saved).toEqual([]);
});

test("A deleted photo goes from Home Mac after 30 days, also while others are saved", async () => {
  const { actor } = homeMac({ room: 9 });
  actor.send(saveDeletedPhotos.create({}));
  actor.send(deletedPhotosRead.create({ photos: [duck] }));
  await actor.settled();
  expect(actor.snapshot().context.photos).toEqual([duck]);
  actor.send(deletedPhotosRead.create({ photos: [] }));
  expect(actor.snapshot().context.photos).toEqual([]);
});

test("the machine has no design errors, and every state can be reached", () => {
  const root = fileURLToPath(new URL(".", import.meta.url));
  const target: InspectTarget = {
    machine: deletedPhotosMachine,
    source: { file: `${root}deleted-photos-machine.ts`, root },
    payloads: { deletedPhotosRead: [{ photos: [beach] }], saveDeletedPhotos: [{}] },
  };
  expect(() => expectNoDesignErrors(target)).not.toThrow();
  expect(() => expectAllStatesReached(target)).not.toThrow();
  // It tries every order of messages: seconds on a busy machine.
}, 30_000);
