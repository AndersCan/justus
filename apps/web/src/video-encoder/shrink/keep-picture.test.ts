import { expect, test } from "vite-plus/test";
import { hasHole, keepPicture, nalLengthBytes } from "./keep-picture";

const avc = { lengthBytes: 2, codec: "avc" } as const;
const unit = (type: number, ...payload: number[]) => [0, payload.length + 1, type, ...payload];

test("text beside the picture is left out", () => {
  const frame = Uint8Array.from([...unit(6, 1, 2, 3), ...unit(0x65, 7, 8), ...unit(12, 9)]);
  expect([...keepPicture(frame, 2)]).toEqual(unit(0x65, 7, 8));
});

test("a frame with only picture is the same bytes", () => {
  const frame = Uint8Array.from([...unit(0x67, 1), ...unit(0x68, 2), ...unit(0x65, 3)]);
  expect(keepPicture(frame, 2)).toBe(frame);
});

test("a frame that is cut off is refused", () => {
  const frame = Uint8Array.from([0, 9, 0x65, 1]);
  expect(() => keepPicture(frame, 2)).toThrow("cut off");
});

test("a picture with a hole of zeros is refused", () => {
  const picture = Uint8Array.from([2, 60, 0x65, ...Array.from({ length: 571 }, () => 7)]);
  expect(keepPicture(picture, 2)).toBe(picture);
  expect(() => keepPicture(picture.fill(0, 40, 560), 2)).toThrow("hole");
});

test("a frame lost as a whole is refused", () => {
  expect(() => keepPicture(new Uint8Array(40), 2)).toThrow("hole");
});

test("padding and a camera's own notes are not a hole", () => {
  const zeros = Array.from({ length: 600 }, () => 0);
  const picture = unit(0x65, 7, 8);
  const padded = Uint8Array.from([...picture, ...zeros]);
  const noted = Uint8Array.from([2, 89, 6, ...zeros, ...picture]);
  expect([...keepPicture(padded, 2)]).toEqual(picture);
  expect([...keepPicture(noted, 2)]).toEqual(picture);
  expect(hasHole(Uint8Array.from([...picture, ...zeros, ...picture]), avc)).toBe(true);
  // The first byte of an H.265 slice, and of a note.
  expect(hasHole(Uint8Array.from([2, 89, 0x26, ...zeros]), { ...avc, codec: "hevc" })).toBe(true);
  expect(hasHole(Uint8Array.from([2, 89, 0x4e, ...zeros]), { ...avc, codec: "hevc" })).toBe(false);
});

test("the setup record says how long a length is", () => {
  expect(nalLengthBytes(Uint8Array.from([1, 100, 0, 31, 0xff]))).toBe(4);
  expect(() => nalLengthBytes(undefined)).toThrow("setup record");
});
