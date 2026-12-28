import { expect, test } from "vite-plus/test";
import { answerHoldAsk, type HoldAsk, MAX_ASKED_IDS, parseHoldMessage } from "./hold-messages.ts";

const ALBUM = "a".repeat(64);
const ASK: HoldAsk = { kind: "holdAsk", album: ALBUM, ask: "1", ids: ["beach", "cabin"] };

function idsOf(count: number): string[] {
  return Array.from({ length: count }, (_, at) => `p${at}`);
}

test("an ask and an answer are read, and nothing else in them", () => {
  expect(parseHoldMessage({ ...ASK, more: 1 })).toEqual(ASK);
  expect(parseHoldMessage({ ...ASK, kind: "holdAnswer", ids: [] })).toEqual({
    ...ASK,
    kind: "holdAnswer",
    ids: [],
  });
  expect(parseHoldMessage({ ...ASK, album: ALBUM.toUpperCase() })).toEqual(ASK);
  expect(parseHoldMessage({ ...ASK, ids: idsOf(MAX_ASKED_IDS) })).toBeDefined();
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
  ["ids that are no list", { ...ASK, ids: { 0: "beach", length: 1 } }],
  ["201 ids", { ...ASK, ids: idsOf(MAX_ASKED_IDS + 1) }],
  ["an id that is a number", { ...ASK, ids: ["beach", 1] }],
  ["an id with a path in it", { ...ASK, ids: ["beach", "../folder"] }],
  ["an empty id", { ...ASK, ids: [""] }],
])("a malformed message is refused whole: %s", (_name, message) => {
  expect(parseHoldMessage(message)).toBeUndefined();
});

test("somebody not in the album gets no answer, and no photo is looked at", async () => {
  const looked: string[] = [];
  const answer = await answerHoldAsk(ASK, {
    isAskerInAlbum: () => false,
    isHeld(_album, id) {
      looked.push(id);
      return Promise.resolve(true);
    },
  });
  expect({ answer, looked }).toEqual({ answer: undefined, looked: [] });
});

test("only photos this phone holds are named, and one that cannot be looked at is not", async () => {
  const answer = await answerHoldAsk(
    { ...ASK, ids: ["beach", "cabin", "damaged"] },
    {
      isAskerInAlbum: (album) => album === ALBUM,
      isHeld: (album, id) =>
        id === "damaged"
          ? Promise.reject(new Error("timed out"))
          : Promise.resolve(album === ALBUM && id === "cabin"),
    },
  );
  expect(answer).toEqual({ kind: "holdAnswer", album: ALBUM, ask: "1", ids: ["cabin"] });
});
