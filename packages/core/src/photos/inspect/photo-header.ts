import type { HdrLayer, OriginalFacts } from "../original-facts";

/** What a format's parser found, before the limits are checked. */
export interface PhotoHeader {
  format: "jpeg" | "heic" | "png" | "webp";
  width: number;
  height: number;
  hdr: OriginalFacts["hdr"];
  /** Empty unless hdr is "yes". */
  hdrLayers: HdrLayer[];
  maybeMotion: boolean;
  /** Pixels a decoder really works through, when that can be more than width times height. */
  codedPixels: number;
  /** More than 8 bits for each colour: a decoder needs twice the memory. */
  isDeep?: boolean;
  /** Pixels of the main picture, when it shows only a part of them. */
  uncroppedPixels?: number;
  /** Pixels of the largest other picture in the file. */
  innerPixels: number;
  /** Pixels of the largest progressive picture in the file. */
  progressivePixels: number;
}
