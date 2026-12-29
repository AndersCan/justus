/** True for the error of a drive lookup or read that ran out of time: whether the file is here is not known. */
export function isTimeout(thrown: unknown): boolean {
  return thrown instanceof Error && "code" in thrown && thrown.code === "REQUEST_TIMEOUT";
}

/** True when an error says that a drive was written with a key that this device does not have for it, however often it is read. */
export function isOtherKey(thrown: unknown): boolean {
  return thrown instanceof Error && "code" in thrown && thrown.code === "DECODING_ERROR";
}
