/**
 * Sealing album keys to a phone's X-Wing key: ML-KEM-768 + X25519 (`ml_kem768_x25519`).
 *
 * Pure: no I/O. The seed and the randomness come in as arguments, and this is the only module that
 * imports the KEM, so the swap to sodium-native's KEM (sodium-native#260) touches this file alone.
 *
 * Sealed bytes: `0x01 ‖ kemCiphertext(1120) ‖ nonce(24) ‖ xchacha20poly1305(sharedSecret, nonce, plain, ad)`.
 * `ad` is bound to the seal: opening with other `ad` fails the same way as tampered bytes do.
 */
import { ml_kem768_x25519 } from "@noble/post-quantum/hybrid.js";
import sodium from "sodium-native";

export const XWING_VERSION = 0x01;
export const XWING_PUBLIC_KEY_BYTES = 1216;
export const XWING_SEED_BYTES = 32;
const CIPHER_TEXT_BYTES = 1120;
const NONCE_BYTES = 24;
const TAG_BYTES = 16;
const ENCAPSULATE_RANDOM_BYTES = 64;

/** Fills `length` random bytes. Passed in, so no module reaches for `globalThis.crypto`. */
export type Random = (length: number) => Uint8Array;

export type XWingKeyPair = { publicKey: Uint8Array; secretKey: Uint8Array };

/** The key pair for a 32-byte seed. The same seed always gives the same key pair. */
export function xwingKeyPair(seed: Uint8Array): XWingKeyPair {
  if (seed.length !== XWING_SEED_BYTES) throw new Error("x-wing seed is not 32 bytes");
  return ml_kem768_x25519.keygen(seed);
}

/** Seals `plain` to `publicKey`, binding `ad`. Throws on a public key of the wrong length. */
export function xwingSeal(
  publicKey: Uint8Array,
  plain: Uint8Array,
  ad: Uint8Array,
  random: Random,
): Uint8Array {
  if (publicKey.length !== XWING_PUBLIC_KEY_BYTES) throw new Error("x-wing public key is not 1216 bytes");
  const { cipherText, sharedSecret } = ml_kem768_x25519.encapsulate(
    publicKey,
    random(ENCAPSULATE_RANDOM_BYTES),
  );
  const nonce = random(NONCE_BYTES);
  const box = Buffer.alloc(plain.length + TAG_BYTES);
  sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
    box,
    Buffer.from(plain),
    Buffer.from(ad),
    null,
    Buffer.from(nonce),
    Buffer.from(sharedSecret),
  );
  return Buffer.concat([Buffer.from([XWING_VERSION]), Buffer.from(cipherText), Buffer.from(nonce), box]);
}

/**
 * Opens bytes sealed to `secretKey` with the same `ad`. Throws for an unknown version, bytes too
 * short to hold a seal, and bytes not sealed to this key with this `ad` (wrong recipient, wrong
 * `ad`, or tampered).
 */
export function xwingOpen(secretKey: Uint8Array, sealed: Uint8Array, ad: Uint8Array): Uint8Array {
  if (sealed.length === 0) throw new Error("sealed bytes are empty");
  if (sealed[0] !== XWING_VERSION) throw new Error(`unknown x-wing version ${sealed[0]}`);
  const headLength = 1 + CIPHER_TEXT_BYTES + NONCE_BYTES;
  if (sealed.length < headLength + TAG_BYTES) throw new Error("sealed bytes are too short");
  const cipherText = sealed.subarray(1, 1 + CIPHER_TEXT_BYTES);
  const nonce = sealed.subarray(1 + CIPHER_TEXT_BYTES, headLength);
  const box = sealed.subarray(headLength);
  const sharedSecret = ml_kem768_x25519.decapsulate(cipherText, secretKey);
  const plain = Buffer.alloc(box.length - TAG_BYTES);
  try {
    sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
      plain,
      null,
      Buffer.from(box),
      Buffer.from(ad),
      Buffer.from(nonce),
      Buffer.from(sharedSecret),
    );
  } catch {
    throw new Error("not sealed to this key with this data, or tampered");
  }
  return new Uint8Array(plain);
}
