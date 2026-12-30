import { jpeg } from "../../../packages/core/src/photos/inspect/testing-photo.ts";

/** A JPEG that another phone shows. The bytes behind the picture tell one from another. */
export function smallPhoto(...ownBytes: number[]): Uint8Array {
  return new Uint8Array(Buffer.concat([jpeg({ width: 4, height: 3 }), Buffer.from(ownBytes)]));
}
