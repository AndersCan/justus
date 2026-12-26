/**
 * Seals album keys to a phone's X-Wing key (ML-KEM-768 + X25519) and opens them with its seed.
 * Pure: the seed and the randomness are passed in. Errors come back as left values.
 */
import { Either } from "@mantaq/utils";
import { ml_kem768_x25519 } from "@noble/post-quantum/hybrid.js";
import * as sodium from "sodium-native";

export const XWING_VERSION = 0x01;
export const XWING_PUBLIC_KEY_BYTES = 1216;
export const XWING_SEED_BYTES = 32;
const CIPHER_TEXT_BYTES = 1120;
// libsodium secretbox sizes, written out: the Bare build of sodium-native does not export these constants.
const NONCE_BYTES = 24;
const TAG_BYTES = 16;
const BOX_KEY_BYTES = 32;
const ENCAPSULATE_RANDOM_BYTES = 64;
/** Bytes a seal adds to its plaintext: version, KEM ciphertext, nonce and box tag. */
export const XWING_SEAL_OVERHEAD_BYTES = 1 + CIPHER_TEXT_BYTES + NONCE_BYTES + TAG_BYTES;

/** Fills `length` random bytes. Passed in so no module reaches for a global random source. */
export type Random = (length: number) => Uint8Array;

export type XwingKeyPair = { publicKey: Uint8Array; secretKey: Uint8Array };

export interface XwingSealOptions {
  plain: Uint8Array;
  associatedData: Uint8Array;
  random: Random;
}

export interface XwingOpenOptions {
  sealed: Uint8Array;
  associatedData: Uint8Array;
}

/** The key pair for a 32-byte seed. The same seed always gives the same key pair. */
export function xwingKeyPair(seed: Uint8Array): Either<Error, XwingKeyPair> {
  if (seed.length !== XWING_SEED_BYTES) {
    return Either.left(new Error("x-wing seed is not 32 bytes"));
  }
  return Either.right(ml_kem768_x25519.keygen(seed));
}

/**
 * Sealed bytes: version ‖ kemCiphertext ‖ nonce ‖ secretbox. The box key hashes the shared secret
 * with `associatedData`, so opening with other associated data fails like tampered bytes do.
 */
export function xwingSeal(
  publicKey: Uint8Array,
  options: XwingSealOptions,
): Either<Error, Uint8Array> {
  if (publicKey.length !== XWING_PUBLIC_KEY_BYTES) {
    return Either.left(new Error("x-wing public key is not 1216 bytes"));
  }
  const { cipherText, sharedSecret } = ml_kem768_x25519.encapsulate(
    publicKey,
    options.random(ENCAPSULATE_RANDOM_BYTES),
  );
  const nonce = options.random(NONCE_BYTES);
  const box = Buffer.alloc(options.plain.length + TAG_BYTES);
  sodium.crypto_secretbox_easy(
    box,
    Buffer.from(options.plain),
    Buffer.from(nonce),
    boxKey(sharedSecret, options.associatedData),
  );
  return Either.right(
    Buffer.concat([Buffer.from([XWING_VERSION]), Buffer.from(cipherText), Buffer.from(nonce), box]),
  );
}

/** Opens bytes sealed to `secretKey` with the same associated data. Wrong key, data or tampering all fail. */
export function xwingOpen(
  secretKey: Uint8Array,
  options: XwingOpenOptions,
): Either<Error, Uint8Array> {
  const { sealed, associatedData } = options;
  if (sealed.length === 0) return Either.left(new Error("sealed bytes are empty"));
  if (sealed[0] !== XWING_VERSION) {
    return Either.left(new Error(`unknown x-wing version ${sealed[0]}`));
  }
  const headLength = 1 + CIPHER_TEXT_BYTES + NONCE_BYTES;
  if (sealed.length < headLength + TAG_BYTES) {
    return Either.left(new Error("sealed bytes are too short"));
  }
  if (secretKey.length !== ml_kem768_x25519.lengths.secretKey) {
    return Either.left(new Error("x-wing secret key has the wrong length"));
  }
  const cipherText = sealed.subarray(1, 1 + CIPHER_TEXT_BYTES);
  const nonce = sealed.subarray(1 + CIPHER_TEXT_BYTES, headLength);
  const box = sealed.subarray(headLength);
  const sharedSecret = ml_kem768_x25519.decapsulate(cipherText, secretKey);
  const plain = Buffer.alloc(box.length - TAG_BYTES);
  const opened = sodium.crypto_secretbox_open_easy(
    plain,
    Buffer.from(box),
    Buffer.from(nonce),
    boxKey(sharedSecret, associatedData),
  );
  if (!opened) return Either.left(new Error("not sealed to this key with this data, or tampered"));
  return Either.right(new Uint8Array(plain));
}

function boxKey(sharedSecret: Uint8Array, associatedData: Uint8Array): Buffer {
  const key = Buffer.alloc(BOX_KEY_BYTES);
  sodium.crypto_generichash(
    key,
    Buffer.concat([Buffer.from(sharedSecret), Buffer.from(associatedData)]),
  );
  return key;
}
