import { inspectPhoto } from "@justus/core";
import {
  countedFile,
  GOOGLE_XMP,
  GPS_EXIF,
  ISO_NUMBERS,
  ISO_VERSION,
  jpeg,
  jpegWithInner,
} from "../../../../packages/core/src/photos/inspect/testing-photo.ts";
import {
  addFakeNode,
  createFakeDriveStore,
  createFakeHub,
  setFakeNodeConnected,
} from "../../test/fakes/fake-world.ts";
import type { Drive, DriveEntry, DriveStore } from "../ports/drive-store.ts";
import type { OriginalRef } from "./open-original.ts";

/** Photos and in-memory drives for the tests of asking and converting. */

const SIZE = { width: 64, height: 48 };
const LAYER = jpeg({ width: 32, height: 24, extra: [GOOGLE_XMP, ISO_NUMBERS] });

/** An HDR photo that names the place. */
export const ORIGINAL = hdrPhoto([GPS_EXIF]);
/** The same photo as a converter should make it. */
export const CONVERTED = hdrPhoto([]);

export const BAD_FILES: [string, Uint8Array][] = [
  ["a dull file", jpeg(SIZE)],
  ["a file that names the place", ORIGINAL],
  ["a file of another size", jpegWithInner({ width: 60, height: 48, inner: [LAYER] })],
  ["a file with more after the photo", Buffer.concat([CONVERTED, new Uint8Array(5_000)])],
  ["no picture at all", Buffer.from("nothing")],
];

function hdrPhoto(extra: Uint8Array[]): Uint8Array {
  return jpegWithInner({ ...SIZE, extra: [...extra, GOOGLE_XMP, ISO_VERSION], inner: [LAYER] });
}

export interface TestDrive extends Drive {
  /** Paths that were sent to a phone in the last seconds. */
  sentLately: Set<string>;
}

export function testDrive(drive: Drive): TestDrive {
  const sentLately = new Set<string>();
  return {
    ...drive,
    sentLately,
    sentWithin: (path) => Promise.resolve(sentLately.has(path)),
    async clearWhenIdle(path) {
      await drive.clear(path);
      return "cleared";
    },
  };
}

/** Connected phones that all see each other's drives. */
export function createPhones(): { add(): DriveStore } {
  const hub = createFakeHub();
  return {
    add() {
      const node = addFakeNode(hub);
      setFakeNodeConnected({ hub, node, connected: true });
      return createFakeDriveStore({ hub, node });
    },
  };
}

export interface PhotoInOptions {
  id: string;
  bytes?: Uint8Array;
}

/** Puts an original into a drive, with the record its adder would write. */
export async function putPhoto(drive: Drive, options: PhotoInOptions): Promise<OriginalRef> {
  const { id, bytes = ORIGINAL } = options;
  const path = `/photos/${id}.jpg`;
  await drive.put(path, bytes);
  const inspected = await inspectPhoto(countedFile(bytes).read, { size: bytes.length });
  if (!inspected.ok) throw new Error(`the test photo is ${inspected.why}`);
  return { folderId: "summer", id, drive, path, facts: inspected.facts };
}

/** The converted files a drive lists. */
export async function listMade(drive: Drive): Promise<DriveEntry[]> {
  const entries: DriveEntry[] = [];
  for await (const entry of drive.list("/made")) entries.push(entry);
  return entries;
}

/** Lets everything that waits for no timer finish. */
export async function settle(): Promise<void> {
  for (let round = 0; round < 60; round++) await new Promise((resolve) => setImmediate(resolve));
}
