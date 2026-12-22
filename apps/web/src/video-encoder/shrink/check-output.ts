import { EncoderError } from "../encoder-error";
import { openInput } from "../source/open-source";

export interface ExpectedOutput {
  hasSound: boolean;
  durationMs: number;
}

const MIN_SHORTFALL_MS = 500;
const SHORTFALL_SHARE = 0.02;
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
    if (sounds.length !== (expected.hasSound ? 1 : 0)) {
      throw new EncoderError("sound-would-be-lost", `${sounds.length} sound tracks in the output`);
    }
    const [sound] = sounds;
    if (sound && (await sound.getFirstTimestampOrNull()) === null) {
      throw new EncoderError("sound-would-be-lost", "the sound track is empty");
    }
    const durationMs = (await input.computeDuration()) * MS_PER_SECOND;
    const allowed = Math.max(MIN_SHORTFALL_MS, expected.durationMs * SHORTFALL_SHARE);
    if (expected.durationMs - durationMs > allowed) {
      throw new EncoderError("unreadable", "the source ends early");
    }
  } finally {
    input.dispose();
  }
}
