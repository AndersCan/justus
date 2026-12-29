import { expect, test } from "vite-plus/test";
import {
  answerHoldAsk,
  type AskedPhoto,
  type HoldAsk,
  MAX_ASKED_IDS,
  parseHoldMessage,
} from "./hold-messages.ts";

const ALBUM = "a".repeat(64);
const DRIVE = "d".repeat(64);
const BEACH = { drive: DRIVE, id: "beach" };
const CABIN = { drive: DRIVE, id: "cabin" };
const ASK: HoldAsk = { kind: "holdAsk", album: ALBUM, ask: "1", photos: [BEACH, CABIN] };

function photosOf(count: number): AskedPhoto[] {
  return Array.from({ length: count }, (_, at) => ({ drive: DRIVE, id: `p${at}` }));
}

test("an ask and an answer are read, and nothing else in them", () => {
  expect(parseHoldMessage({ ...ASK, more: 1 })).toEqual(ASK);
  expect(parseHoldMessage({ ...ASK, kind: "holdAnswer", photos: [] })).toEqual({
    ...ASK,
    kind: "holdAnswer",
    photos: [],
  });
  expect(parseHoldMessage({ ...ASK, album: ALBUM.toUpperCase() })).toEqual(ASK);
  const upper = { ...BEACH, drive: DRIVE.toUpperCase(), more: 1 };
  expect(parseHoldMessage({ ...ASK, photos: [upper, CABIN] })).toEqual(ASK);
  expect(parseHoldMessage({ ...ASK, photos: photosOf(MAX_ASKED_IDS) })).toBeDefined();
});

test.each([
  ["nothing", null],
  ["text", "holdAsk"],
  ["another kind", { ...ASK, kind: "offer" }],
  ["no album", { ...ASK, album: undefined }],
  ["an album that is not hex", { ...ASK, album: "z".repeat(64) }],
  ["a short album", { ...ASK, album: "a".repeat(63) }],
  ["an ask that is a number", { ...ASK, ask: 1 }],
  ["an empty ask", { ...ASK, ask: "" }],
  ["a long ask", { ...ASK, ask: "a".repeat(65) }],
  ["ids without drives", { kind: "holdAsk", album: ALBUM, ask: "1", ids: ["beach"] }],
  ["photos that are no list", { ...ASK, photos: { 0: BEACH, length: 1 } }],
  ["201 photos", { ...ASK, photos: photosOf(MAX_ASKED_IDS + 1) }],
  ["a photo that is only an id", { ...ASK, photos: [BEACH, "cabin"] }],
  ["a photo without a drive", { ...ASK, photos: [BEACH, { id: "cabin" }] }],
  ["a drive that is not hex", { ...ASK, photos: [{ ...BEACH, drive: "z".repeat(64) }] }],
  ["an id that is a number", { ...ASK, photos: [BEACH, { drive: DRIVE, id: 1 }] }],
  ["an id with a path in it", { ...ASK, photos: [BEACH, { drive: DRIVE, id: "../folder" }] }],
  ["an empty id", { ...ASK, photos: [{ drive: DRIVE, id: "" }] }],
])("a malformed message is refused whole: %s", (_name, message) => {
  expect(parseHoldMessage(message)).toBeUndefined();
});

test("somebody not in the album gets no answer, and no photo is looked at", async () => {
  const looked: string[] = [];
  const answer = await answerHoldAsk(ASK, {
    isAskerInAlbum: () => false,
    isHeld(_album, { id }) {
      looked.push(id);
      return Promise.resolve(true);
    },
  });
  expect({ answer, looked }).toEqual({ answer: undefined, looked: [] });
});

test("only photos this phone holds are named, and one that cannot be looked at is not", async () => {
  const answer = await answerHoldAsk(
    { ...ASK, photos: [BEACH, CABIN, { drive: DRIVE, id: "damaged" }] },
    {
      isAskerInAlbum: (album) => album === ALBUM,
      isHeld: (album, { id }) =>
        id === "damaged"
          ? Promise.reject(new Error("timed out"))
          : Promise.resolve(album === ALBUM && id === "cabin"),
    },
  );
  expect(answer).toEqual({ kind: "holdAnswer", album: ALBUM, ask: "1", photos: [CABIN] });
});
