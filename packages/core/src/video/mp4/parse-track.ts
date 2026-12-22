import { readFourcc } from "./byte-fields";
import { childBoxes } from "./child-boxes";
import type { Box, BoxBudget } from "./child-boxes";
import { parseSampleTable } from "./sample-table";
import type { SampleTable } from "./sample-table-types";
import type { SpsFacts } from "../codec/parse-sps";
import type { AacFacts } from "../codec/parse-aac-config";
import { collectBoxes, countBoxes } from "./track-context";
import type { TrackContext } from "./track-context";
import { parseVideoEntry } from "./parse-video-entry";
import type { Colour } from "./parse-video-entry";
import { parseAudioEntry } from "./parse-audio-entry";
import { parseEdit, parseMediaTimescale, parseTrackHeader } from "./track-headers";
import type { Rotation, TrackEdit, TrackHeader } from "./track-headers";
import { onlyBox, readDref, readSingleEntry } from "./track-containers";

export type { Rotation, TrackEdit } from "./track-headers";
export type { TrackContext } from "./track-context";

interface TrackCommon {
  table: SampleTable;
  durationMs: number;
  edit: TrackEdit | "complex";
}

export interface VideoTrack extends TrackCommon {
  kind: "video";
  entry: string;
  /** undefined = a matrix that is not a quarter turn */
  rotation: Rotation | undefined;
  /** only avc1 */
  sps: SpsFacts | undefined;
  /** pasp absent or 1:1 */
  squareEntry: boolean;
  colour: Colour | undefined;
  hdrBox: boolean;
  interlacedEntry: boolean;
  /** SPS size (else entry size), swapped for quarter turns */
  displayed: { width: number; height: number };
  /** tkhd size differs from the picture size by more than 1 */
  scaled: boolean;
}

export interface AudioTrack extends TrackCommon {
  kind: "audio";
  entry: string;
  aac: AacFacts | undefined;
  /** sample entry version != 0, or a chan or wave box */
  quickTimeEntry: boolean;
}

export interface OtherTrack {
  kind: "other";
}

export type Track = VideoTrack | AudioTrack | OtherTrack;

const TRAK_KNOWN = ["tkhd", "edts", "mdia"];
const EDTS_KNOWN = ["elst"];
const MDIA_KNOWN = ["mdhd", "hdlr", "minf"];
const MINF_KNOWN = ["vmhd", "smhd", "hdlr", "dinf", "stbl"];
const DINF_KNOWN = ["dref"];
const STBL_KNOWN = [
  "stsd",
  "stts",
  "ctts",
  "stsz",
  "stsc",
  "stco",
  "co64",
  "stss",
  "sdtp",
  "sgpd",
  "sbgp",
  "cslg",
];
const HANDLER_TYPE_OFFSET = 8;
const MAX_PICTURE_DRIFT = 1;

interface TrackCore {
  header: TrackHeader;
  table: SampleTable;
  durationMs: number;
  edit: TrackEdit | "complex";
  entryBox: Box;
}

interface SampleParts {
  table: SampleTable;
  entryBox: Box;
}

interface MediaParts extends SampleParts {
  timescale: number;
}

interface EditListFound {
  payload: Uint8Array | undefined;
}

interface PictureSize {
  width: number;
  height: number;
}

interface DisplayedSizeOptions {
  rotation: Rotation | undefined;
}

interface ToMillisecondsOptions {
  timescale: number;
}

/** Reads a trak payload. Other handlers return { kind: "other" } before anything is pushed to context. */
export function parseTrack(payload: Uint8Array, context: TrackContext): Track | undefined {
  const handler = readHandler(payload, context.budget);
  if (handler === undefined) {
    return undefined;
  }
  if (handler !== "vide" && handler !== "soun") {
    return { kind: "other" };
  }
  const core = readCore(payload, context);
  if (!core) {
    return undefined;
  }
  return handler === "vide" ? videoTrack(core, context) : audioTrack(core, context);
}

function readHandler(payload: Uint8Array, budget: BoxBudget): string | undefined {
  const trackBoxes = childBoxes(payload, { budget });
  const mediaBox = trackBoxes && onlyBox(trackBoxes, { type: "mdia" });
  if (!mediaBox) {
    return undefined;
  }
  const mediaBoxes = childBoxes(mediaBox.payload, { budget });
  const handlerBox = mediaBoxes && onlyBox(mediaBoxes, { type: "hdlr" });
  if (!handlerBox) {
    return undefined;
  }
  return readFourcc(handlerBox.payload, HANDLER_TYPE_OFFSET);
}

function readCore(payload: Uint8Array, context: TrackContext): TrackCore | undefined {
  const trak = collectBoxes(payload, { context, known: TRAK_KNOWN });
  if (!trak) {
    return undefined;
  }
  const tkhd = onlyBox(trak, { type: "tkhd" });
  const mediaBox = onlyBox(trak, { type: "mdia" });
  if (!tkhd || !mediaBox) {
    return undefined;
  }
  const header = parseTrackHeader(tkhd.payload);
  const media = readMedia(mediaBox.payload, context);
  if (!header || !media) {
    return undefined;
  }
  // Sample lengths and shown times must tell the same length, or one of them hides pictures.
  const { duration, shownDuration } = media.table;
  if (Math.abs(shownDuration - duration) > media.timescale) {
    return undefined;
  }
  const editList = findEditList(trak, context);
  if (!editList) {
    return undefined;
  }
  const edit = parseEdit(editList.payload, {
    firstOffset: media.table.firstOffset,
    duration: media.table.shownDuration,
    timescale: media.timescale,
    movieTimescale: context.movieTimescale,
  });
  if (edit === undefined) {
    return undefined;
  }
  const durationMs = toMilliseconds(media.table.duration, { timescale: media.timescale });
  return { header, table: media.table, durationMs, edit, entryBox: media.entryBox };
}

function readMedia(mediaPayload: Uint8Array, context: TrackContext): MediaParts | undefined {
  const media = collectBoxes(mediaPayload, { context, known: MDIA_KNOWN });
  if (!media) {
    return undefined;
  }
  const mdhd = onlyBox(media, { type: "mdhd" });
  const minf = onlyBox(media, { type: "minf" });
  const timescale = mdhd && parseMediaTimescale(mdhd.payload);
  if (timescale === undefined || !minf) {
    return undefined;
  }
  const samples = readSamples(minf.payload, context);
  return samples && { timescale, ...samples };
}

function readSamples(minfPayload: Uint8Array, context: TrackContext): SampleParts | undefined {
  const minf = collectBoxes(minfPayload, { context, known: MINF_KNOWN });
  if (!minf) {
    return undefined;
  }
  const dinf = onlyBox(minf, { type: "dinf" });
  const stbl = onlyBox(minf, { type: "stbl" });
  if (!dinf || !stbl) {
    return undefined;
  }
  if (!dinfIsSelfContained(dinf, context)) {
    return undefined;
  }
  const stblBoxes = collectBoxes(stbl.payload, { context, known: STBL_KNOWN });
  const stsd = stblBoxes && onlyBox(stblBoxes, { type: "stsd" });
  const entryBox = stsd && readSingleEntry(stsd.payload, context.budget);
  const table = stblBoxes && entryBox && parseSampleTable(stblBoxes);
  return table && entryBox ? { table, entryBox } : undefined;
}

function dinfIsSelfContained(dinf: Box, context: TrackContext): boolean {
  const dinfBoxes = collectBoxes(dinf.payload, { context, known: DINF_KNOWN });
  const dref = dinfBoxes && onlyBox(dinfBoxes, { type: "dref" });
  return dref !== undefined && readDref(dref.payload, context.budget);
}

function findEditList(trak: Box[], context: TrackContext): EditListFound | undefined {
  if (countBoxes(trak, { type: "edts" }) === 0) {
    return { payload: undefined };
  }
  const edts = onlyBox(trak, { type: "edts" });
  const edtsBoxes = edts && collectBoxes(edts.payload, { context, known: EDTS_KNOWN });
  if (!edtsBoxes) {
    return undefined;
  }
  if (countBoxes(edtsBoxes, { type: "elst" }) === 0) {
    return { payload: undefined };
  }
  const elst = onlyBox(edtsBoxes, { type: "elst" });
  return elst ? { payload: elst.payload } : undefined;
}

function videoTrack(core: TrackCore, context: TrackContext): VideoTrack | undefined {
  const entry = parseVideoEntry(core.entryBox, context);
  if (!entry) {
    return undefined;
  }
  const picture: PictureSize = entry.sps
    ? { width: entry.sps.width, height: entry.sps.height }
    : { width: entry.width, height: entry.height };
  const rotation = core.header.rotation;
  return {
    kind: "video",
    table: core.table,
    durationMs: core.durationMs,
    edit: core.edit,
    entry: entry.entry,
    rotation,
    sps: entry.sps,
    squareEntry: entry.squareEntry,
    colour: entry.colour,
    hdrBox: entry.hdrBox,
    interlacedEntry: entry.interlacedEntry,
    displayed: displayedSize(picture, { rotation }),
    scaled: isScaled(core.header, picture),
  };
}

function audioTrack(core: TrackCore, context: TrackContext): AudioTrack | undefined {
  const entry = parseAudioEntry(core.entryBox, context);
  if (!entry) {
    return undefined;
  }
  return {
    kind: "audio",
    table: core.table,
    durationMs: core.durationMs,
    edit: core.edit,
    entry: entry.entry,
    aac: entry.aac,
    quickTimeEntry: entry.quickTimeEntry,
  };
}

function displayedSize(picture: PictureSize, options: DisplayedSizeOptions): PictureSize {
  const isQuarterTurn = options.rotation === 90 || options.rotation === 270;
  return isQuarterTurn ? { width: picture.height, height: picture.width } : picture;
}

function isScaled(header: TrackHeader, picture: PictureSize): boolean {
  const widthDrift = Math.abs(header.width - picture.width);
  const heightDrift = Math.abs(header.height - picture.height);
  return widthDrift > MAX_PICTURE_DRIFT || heightDrift > MAX_PICTURE_DRIFT;
}

function toMilliseconds(units: number, options: ToMillisecondsOptions): number {
  return Math.round((units * 1000) / options.timescale);
}
