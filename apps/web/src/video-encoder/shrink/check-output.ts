import { EncoderError } from "../encoder-error";
import { isShorter } from "@justus/core";
import type { InputTrack } from "mediabunny";
import { openInput } from "../source/open-source";

export interface ExpectedOutput {
  /** Seconds from the start of the output to the last picture of the source. */
  lastPicture: number;
  /** The same for the sound. Absent when the source has none. */
  lastSound?: number;
}

const MS_PER_SECOND = 1000;

/** Reads the finished file back: a dropped track or a source that broke off must not be shared. */
export async function checkOutput(file: Blob, expected: ExpectedOutput): Promise<void> {
  const input = openInput(file);
  try {
    const pictures = await input.getVideoTracks();
    const sounds = await input.getAudioTracks();
    const [picture] = pictures;
    if (!picture || pictures.length > 1) {
      throw new EncoderError("failed", `${pictures.length} video tracks in the output`);
    }
    if (sounds.length !== (expected.lastSound === undefined ? 0 : 1)) {
      throw new EncoderError("sound-would-be-lost", `${sounds.length} sound tracks in the output`);
    }
    const [sound] = sounds;
    if (sound && (await sound.getFirstTimestampOrNull()) === null) {
      throw new EncoderError("sound-would-be-lost", "the sound track is empty");
    }
    // Each on its own: whole sound must not hide a picture that broke off.
    await requireReaches(picture, { seconds: expected.lastPicture });
    if (sound && expected.lastSound !== undefined) {
      await requireReaches(sound, { seconds: expected.lastSound });
    }
  } finally {
    input.dispose();
  }
}

interface RequireReachesOptions {
  seconds: number;
}

async function requireReaches(track: InputTrack, options: RequireReachesOptions): Promise<void> {
  const durationMs = (await track.computeDuration()) * MS_PER_SECOND;
  if (isShorter(durationMs, { promisedMs: options.seconds * MS_PER_SECOND })) {
    throw new EncoderError("unreadable", `the ${track.type} ends early`);
  }
}
