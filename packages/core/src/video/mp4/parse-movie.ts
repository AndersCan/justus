import { readFourcc, readU32, readU64 } from "./byte-fields";
import type { Box } from "./child-boxes";
import type { ChunkRange } from "./chunk-ranges";
import type { Track } from "./parse-track";
import { parseTrack } from "./parse-track";
import type { ReadExactlyOptions, VideoFile } from "./read-exactly";
import { readExactly } from "./read-exactly";
import type { TrackContext } from "./track-context";
import { collectBoxes } from "./track-context";
import { parseMovieHeader } from "./track-headers";

/** Why a file cannot be read as a movie. */
export type MovieFault =
  | "unreadable"
  | "truncated"
  | "not-mp4"
  | "malformed"
  | "fragmented"
  | "index-too-big";

/** A readable movie. tiltedMovie is true when the mvhd matrix is not the identity. */
export interface Movie {
  brand: string;
  layout: "moov-first" | "moov-last";
  mediaRanges: ChunkRange[];
  tracks: Track[];
  foreign: string[];
  spareRanges: ChunkRange[];
  indexSpare: Uint8Array[];
  tiltedMovie: boolean;
  headerDurationMs: number;
}

/** A movie, or the fault that stopped reading it. */
export type MovieResult = { ok: true; movie: Movie } | { ok: false; reason: MovieFault };

type Layout = "moov-first" | "moov-last";
type Outcome<Value> = { ok: true; value: Value } | { ok: false; reason: MovieFault };

interface MoovContent {
  tracks: Track[];
  foreign: string[];
  indexSpare: Uint8Array[];
  tiltedMovie: boolean;
  headerDurationMs: number;
}

interface TopBox {
  type: string;
  start: number;
  size: number;
  headerBytes: number;
  payloadStart: number;
  payloadLength: number;
}

interface TopState {
  boxCount: number;
  brand: string | undefined;
  layout: Layout | undefined;
  sawMdat: boolean;
  content: MoovContent | undefined;
  mediaRanges: ChunkRange[];
  spareRanges: ChunkRange[];
  foreign: string[];
}

interface TopWalk {
  brand: string;
  layout: Layout;
  mediaRanges: ChunkRange[];
  spareRanges: ChunkRange[];
  foreign: string[];
  content: MoovContent;
}

interface TopBoxOptions {
  offset: number;
  state: TopState;
}

interface ApplyOptions {
  box: TopBox;
  state: TopState;
}

interface SizeOptions {
  sizeField: number;
  isLarge: boolean;
  left: number;
}

const MAX_INDEX_BYTES = 16 * 1024 * 1024;
const MAX_FTYP_BYTES = 4 * 1024;
const MAX_TOP_BOXES = 64;
const MOOV_BOX_BUDGET = 2000;
const SHORT_HEADER_BYTES = 8;
const LARGE_HEADER_BYTES = 16;
const LARGE_SIZE_MARKER = 1;
const FOURCC_BYTES = 4;
const LARGE_SIZE_OFFSET = 8;
const FRAGMENT_TYPES: string[] = ["moof", "mfra", "sidx", "styp"];
const SPARE_TYPES: string[] = ["free", "skip", "wide"];
const MOOV_KNOWN_TYPES: string[] = ["mvhd", "trak", "iods", "mvex"];

/** Reads a file's top-level boxes and its moov index. Every failure is a MovieFault; nothing throws. */
export async function parseMovie(file: VideoFile): Promise<MovieResult> {
  const walk = await walkTopLevel(file);
  if (!walk.ok) {
    return walk;
  }
  const { brand, layout, mediaRanges, spareRanges, foreign, content } = walk.value;
  return {
    ok: true,
    movie: {
      brand,
      layout,
      mediaRanges,
      tracks: content.tracks,
      foreign: [...foreign, ...content.foreign],
      spareRanges,
      indexSpare: content.indexSpare,
      tiltedMovie: content.tiltedMovie,
      headerDurationMs: content.headerDurationMs,
    },
  };
}

function fail(reason: MovieFault): { ok: false; reason: MovieFault } {
  return { ok: false, reason };
}

async function walkTopLevel(file: VideoFile): Promise<Outcome<TopWalk>> {
  const state: TopState = {
    boxCount: 0,
    brand: undefined,
    layout: undefined,
    sawMdat: false,
    content: undefined,
    mediaRanges: [],
    spareRanges: [],
    foreign: [],
  };
  let offset = 0;
  while (offset < file.size) {
    const found = await readTopBox(file, { offset, state });
    if (!found.ok) {
      return found;
    }
    const reason = await applyTopBox(file, { box: found.value, state });
    if (reason !== undefined) {
      return fail(reason);
    }
    offset = found.value.start + found.value.size;
  }
  return finishWalk(state);
}

async function readTopBox(file: VideoFile, options: TopBoxOptions): Promise<Outcome<TopBox>> {
  const { offset, state } = options;
  if (state.boxCount >= MAX_TOP_BOXES) {
    return fail("malformed");
  }
  state.boxCount += 1;
  const left = file.size - offset;
  if (left < SHORT_HEADER_BYTES) {
    return fail("malformed");
  }
  const bytes = await readExactly(file, { offset, length: Math.min(LARGE_HEADER_BYTES, left) });
  if (bytes === "unreadable" || bytes === "truncated") {
    return fail(bytes);
  }
  const sizeField = readU32(bytes, 0);
  const isLarge = sizeField === LARGE_SIZE_MARKER;
  if (isLarge && bytes.length < LARGE_HEADER_BYTES) {
    return fail("malformed");
  }
  const type = readFourcc(bytes, 4);
  if (offset === 0 && type !== "ftyp") {
    return fail("not-mp4");
  }
  const headerBytes = isLarge ? LARGE_HEADER_BYTES : SHORT_HEADER_BYTES;
  const size = readSize(bytes, { sizeField, isLarge, left });
  if (size === undefined || size < headerBytes) {
    return fail("malformed");
  }
  if (size > left) {
    return fail("truncated");
  }
  const payloadStart = offset + headerBytes;
  const box: TopBox = {
    type,
    start: offset,
    size,
    headerBytes,
    payloadStart,
    payloadLength: size - headerBytes,
  };
  return { ok: true, value: box };
}

/** Box size from its header. A size field of 0 means "to the end of the file". undefined for a 64-bit size too big to count. */
function readSize(bytes: Uint8Array, options: SizeOptions): number | undefined {
  if (options.isLarge) {
    return readU64(bytes, LARGE_SIZE_OFFSET);
  }
  if (options.sizeField === 0) {
    return options.left;
  }
  return options.sizeField;
}

/** Applies one top-level box to the walk. Returns the fault that stops the walk, if any. */
function applyTopBox(file: VideoFile, options: ApplyOptions): Promise<MovieFault | undefined> {
  const { box, state } = options;
  if (box.type === "ftyp") {
    return applyFtyp(file, { box, state });
  }
  if (box.type === "moov") {
    return applyMoov(file, { box, state });
  }
  return Promise.resolve(applyPlainBox({ box, state }));
}

/** Boxes whose payload is not read: fragment markers, media, spare space and unknown types. */
function applyPlainBox(options: ApplyOptions): MovieFault | undefined {
  const { box, state } = options;
  if (FRAGMENT_TYPES.includes(box.type)) {
    return "fragmented";
  }
  if (box.type === "mdat") {
    state.sawMdat = true;
    state.mediaRanges.push(rangeOf(box));
    return undefined;
  }
  if (SPARE_TYPES.includes(box.type)) {
    if (box.payloadLength > 0) {
      state.spareRanges.push(rangeOf(box));
    }
    return undefined;
  }
  state.foreign.push(box.type);
  return undefined;
}

async function applyFtyp(file: VideoFile, options: ApplyOptions): Promise<MovieFault | undefined> {
  const { box, state } = options;
  const isOversized = box.payloadLength > MAX_FTYP_BYTES;
  if (isOversized || state.brand !== undefined) {
    return "malformed";
  }
  const payload = await readExactly(file, readRange(box));
  if (payload === "unreadable" || payload === "truncated") {
    return payload;
  }
  if (payload.length < FOURCC_BYTES) {
    return "malformed";
  }
  state.brand = readFourcc(payload, 0);
  return undefined;
}

async function applyMoov(file: VideoFile, options: ApplyOptions): Promise<MovieFault | undefined> {
  const { box, state } = options;
  if (state.content !== undefined) {
    return "malformed";
  }
  // Checked before any read, so a fake huge size never asks the file for that many bytes.
  if (box.payloadLength > MAX_INDEX_BYTES) {
    return "index-too-big";
  }
  const payload = await readExactly(file, readRange(box));
  if (payload === "unreadable" || payload === "truncated") {
    return payload;
  }
  const parsed = parseMoov(payload);
  if (!parsed.ok) {
    return parsed.reason;
  }
  state.content = parsed.value;
  state.layout = state.sawMdat ? "moov-last" : "moov-first";
  return undefined;
}

function finishWalk(state: TopState): Outcome<TopWalk> {
  if (state.content === undefined) {
    return fail("truncated");
  }
  if (!state.sawMdat) {
    return fail("malformed");
  }
  if (state.brand === undefined || state.layout === undefined) {
    return fail("malformed");
  }
  return {
    ok: true,
    value: {
      brand: state.brand,
      layout: state.layout,
      mediaRanges: state.mediaRanges,
      spareRanges: state.spareRanges,
      foreign: state.foreign,
      content: state.content,
    },
  };
}

/** Reads moov's children: exactly one mvhd, no mvex (fragmented), and every trak parsed. */
function parseMoov(payload: Uint8Array): Outcome<MoovContent> {
  const context: TrackContext = {
    budget: { remaining: MOOV_BOX_BUDGET },
    movieTimescale: 0,
    foreign: [],
    spare: [],
  };
  const boxes = collectBoxes(payload, { context, known: MOOV_KNOWN_TYPES });
  if (boxes === undefined) {
    return fail("malformed");
  }
  if (boxesOfType(boxes, { type: "mvex" }).length > 0) {
    return fail("fragmented");
  }
  const headers = boxesOfType(boxes, { type: "mvhd" });
  const [headerBox] = headers;
  if (headers.length !== 1 || headerBox === undefined) {
    return fail("malformed");
  }
  const header = parseMovieHeader(headerBox.payload);
  if (header === undefined) {
    return fail("malformed");
  }
  context.movieTimescale = header.timescale;
  const tracks: Track[] = [];
  for (const trackBox of boxesOfType(boxes, { type: "trak" })) {
    const track = parseTrack(trackBox.payload, context);
    if (track === undefined) {
      return fail("malformed");
    }
    tracks.push(track);
  }
  const content: MoovContent = {
    tracks,
    foreign: context.foreign,
    indexSpare: context.spare,
    tiltedMovie: header.rotation !== 0,
    headerDurationMs: header.durationMs,
  };
  return { ok: true, value: content };
}

interface BoxesOfTypeOptions {
  type: string;
}

function boxesOfType(boxes: Box[], options: BoxesOfTypeOptions): Box[] {
  const matches: Box[] = [];
  for (const box of boxes) {
    if (box.type === options.type) {
      matches.push(box);
    }
  }
  return matches;
}

/** Span of a top-level box's payload in the file. */
function rangeOf(box: TopBox): ChunkRange {
  return { start: box.payloadStart, end: box.start + box.size };
}

function readRange(box: TopBox): ReadExactlyOptions {
  return { offset: box.payloadStart, length: box.payloadLength };
}
