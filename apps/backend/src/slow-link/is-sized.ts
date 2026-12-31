/** A chunk with a byte length (Uint8Array, Buffer), as opposed to a string or a null end. */
export function isSized(value: unknown): value is { byteLength: number } {
  return (
    typeof value === "object" &&
    value !== null &&
    "byteLength" in value &&
    typeof value.byteLength === "number"
  );
}
