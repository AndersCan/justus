/** True for the error of a drive lookup or read that ran out of time: whether the file is here is not known. */
export function isTimeout(thrown: unknown): boolean {
  return thrown instanceof Error && "code" in thrown && thrown.code === "REQUEST_TIMEOUT";
}

/** The code of the error of a drive that did not open in time: nothing of it is on this device. */
export const OPEN_TIMEOUT = "OPEN_TIMEOUT";

/** True when an error says that what was asked for is not on this device, or was written with a key it does not have. */
export function isNotHere(thrown: unknown): boolean {
  const code = thrown instanceof Error && "code" in thrown ? thrown.code : undefined;
  return isTimeout(thrown) || code === OPEN_TIMEOUT || code === "DECODING_ERROR";
}
