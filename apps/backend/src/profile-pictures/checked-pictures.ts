import { checkPicture, PICTURE_LIMITS } from "../photos/others-picture";
import type { ReceivedOptions } from "./sharing";

/** Whether a profile picture is a JPEG small enough to draw. A small file can say that it is huge. */
export async function isDrawablePicture(picture: Uint8Array): Promise<boolean> {
  const checked = await checkPicture(
    (start, length) => Promise.resolve(picture.subarray(start, start + length)),
    { size: picture.length, limit: PICTURE_LIMITS.profile },
  );
  return checked === "good";
}

/**
 * Hands on the pictures that may be drawn, and that somebody has none, in the order they came. One that may not is
 * ignored, as if it was never sent.
 */
export function checkedPictures(
  receive: (event: ReceivedOptions) => void,
): (event: ReceivedOptions) => void {
  let last = Promise.resolve();

  async function check(event: ReceivedOptions): Promise<void> {
    const { picture } = event;
    if (picture === undefined || (await isDrawablePicture(picture))) receive(event);
  }

  return (event) => {
    last = last
      .then(() => check(event))
      .catch(() => console.error("[justus] a profile picture could not be handled"));
  };
}
