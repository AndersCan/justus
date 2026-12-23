/** True for the error of a drive lookup or read that ran out of time: whether the file is here is not known. */
export function isTimeout(thrown: unknown): boolean {
  return thrown instanceof Error && "code" in thrown && thrown.code === "REQUEST_TIMEOUT";
}
