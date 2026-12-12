import { Either } from "@mantaq/utils";
import { randomBytes } from "node:crypto";
import { describe, expect, test } from "vite-plus/test";
import { XWING_VERSION, xwingKeyPair, xwingOpen, xwingSeal } from "./x-wing.ts";

interface SealedOptions {
  data: Uint8Array;
}

function random(length: number): Uint8Array {
  return new Uint8Array(randomBytes(length));
}

const seed = new Uint8Array(32).fill(7);
const otherSeed = new Uint8Array(32).fill(9);
const plain = new Uint8Array(Buffer.from("album key bytes"));
const associatedData = Buffer.from("album:one");

function keyPairFrom(from: Uint8Array) {
  const result = xwingKeyPair(from);
  expect(Either.isRight(result)).toBe(true);
  return Either.getRight(result) ?? { publicKey: new Uint8Array(), secretKey: new Uint8Array() };
}

function sealFor(publicKey: Uint8Array, options: SealedOptions) {
  const result = xwingSeal(publicKey, { plain, associatedData: options.data, random });
  expect(Either.isRight(result)).toBe(true);
  return Either.getRight(result) ?? new Uint8Array();
}

describe("x-wing seal and open", () => {
  test("a seal opens with the recipient's secret key and the same associated data", () => {
    const { publicKey, secretKey } = keyPairFrom(seed);
    const sealed = sealFor(publicKey, { data: associatedData });
    expect(Either.getRight(xwingOpen(secretKey, { sealed, associatedData }))).toEqual(plain);
  });

  test("an empty plain round-trips", () => {
    const { publicKey, secretKey } = keyPairFrom(seed);
    const result = xwingSeal(publicKey, { plain: new Uint8Array(), associatedData, random });
    const sealed = Either.getRight(result) ?? new Uint8Array();
    expect(Either.getRight(xwingOpen(secretKey, { sealed, associatedData }))).toEqual(
      new Uint8Array(),
    );
  });

  test("the same seed always gives the same public key", () => {
    expect(keyPairFrom(seed).publicKey).toEqual(keyPairFrom(seed).publicKey);
    expect(keyPairFrom(seed).publicKey).not.toEqual(keyPairFrom(otherSeed).publicKey);
  });

  test("the wrong recipient gets an error value", () => {
    const { publicKey } = keyPairFrom(seed);
    const { secretKey: wrongSecret } = keyPairFrom(otherSeed);
    const sealed = sealFor(publicKey, { data: associatedData });
    const result = xwingOpen(wrongSecret, { sealed, associatedData });
    expect(Either.getLeft(result)?.message).toBe(
      "not sealed to this key with this data, or tampered",
    );
  });

  test("the wrong associated data gets an error value", () => {
    const { publicKey, secretKey } = keyPairFrom(seed);
    const sealed = sealFor(publicKey, { data: associatedData });
    const wrongData = Buffer.from("album:two");
    expect(Either.isLeft(xwingOpen(secretKey, { sealed, associatedData: wrongData }))).toBe(true);
  });

  test("tampered bytes get an error value", () => {
    const { publicKey, secretKey } = keyPairFrom(seed);
    const sealed = sealFor(publicKey, { data: associatedData });
    sealed[sealed.length - 1] ^= 0x01;
    expect(Either.isLeft(xwingOpen(secretKey, { sealed, associatedData }))).toBe(true);
  });

  test("version 0x02 gets an error value", () => {
    const { publicKey, secretKey } = keyPairFrom(seed);
    const sealed = sealFor(publicKey, { data: associatedData });
    sealed[0] = 0x02;
    const result = xwingOpen(secretKey, { sealed, associatedData });
    expect(Either.getLeft(result)?.message).toBe("unknown x-wing version 2");
  });

  test("empty and too short bytes get an error value", () => {
    const { secretKey } = keyPairFrom(seed);
    const short = new Uint8Array([XWING_VERSION, 0, 0]);
    const messages = [new Uint8Array(), short].map(
      (sealed) => Either.getLeft(xwingOpen(secretKey, { sealed, associatedData }))?.message,
    );
    expect(messages).toEqual(["sealed bytes are empty", "sealed bytes are too short"]);
  });

  test("a secret key of the wrong length gets an error value", () => {
    const { publicKey } = keyPairFrom(seed);
    const sealed = sealFor(publicKey, { data: associatedData });
    const result = xwingOpen(new Uint8Array(5), { sealed, associatedData });
    expect(Either.getLeft(result)?.message).toBe("x-wing secret key has the wrong length");
  });

  test("a seed or public key of the wrong length gets an error value", () => {
    expect(Either.isLeft(xwingKeyPair(new Uint8Array(31)))).toBe(true);
    const result = xwingSeal(new Uint8Array(10), { plain, associatedData, random });
    expect(Either.getLeft(result)?.message).toBe("x-wing public key is not 1216 bytes");
  });
});
