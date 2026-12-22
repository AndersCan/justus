import { readU16 } from "./byte-fields";
import { type Box, childBoxes } from "./child-boxes";
import { type AacFacts, parseEsds } from "../codec/parse-aac-config";
import { collectBoxes, countBoxes, findBox, type TrackContext } from "./track-context";

/** Facts read from one audio sample entry. */
export interface AudioEntry {
  entry: string;
  aac: AacFacts | undefined;
  quickTimeEntry: boolean;
}

/** The children of an mp4a entry and the context its wave boxes are budgeted from. */
export interface FindEsdsOptions {
  children: Box[];
  context: TrackContext;
}

const AUDIO_ENTRY = "mp4a";
const VERSION_OFFSET = 8;
const VERSION_END = 10;
const AUDIO_KNOWN_CHILDREN = ["esds", "btrt", "chan", "wave"];

/** Reads an mp4a entry. Other entries return with no AAC facts. undefined when the layout is broken or there are two esds boxes. */
export function parseAudioEntry(box: Box, context: TrackContext): AudioEntry | undefined {
  if (box.type !== AUDIO_ENTRY) {
    return { entry: box.type, aac: undefined, quickTimeEntry: false };
  }
  if (box.payload.length < VERSION_END) {
    return undefined;
  }
  const version = readU16(box.payload, VERSION_OFFSET);
  const childStart = childStartOffset(version);
  if (childStart === undefined || box.payload.length < childStart) {
    return undefined;
  }
  const children = collectBoxes(box.payload.subarray(childStart), {
    context,
    known: AUDIO_KNOWN_CHILDREN,
  });
  if (children === undefined) {
    return undefined;
  }
  const esdsBoxes = findEsdsBoxes({ children, context });
  if (esdsBoxes === undefined || esdsBoxes.length > 1) {
    return undefined;
  }
  const esdsBox = esdsBoxes[0];
  const hasChannelBox = countBoxes(children, { boxType: "chan" }) > 0;
  const hasWaveBox = countBoxes(children, { boxType: "wave" }) > 0;
  const isOldVersion = version !== 0;
  return {
    entry: box.type,
    aac: esdsBox === undefined ? undefined : parseEsds(esdsBox.payload),
    quickTimeEntry: isOldVersion || hasChannelBox || hasWaveBox,
  };
}

function childStartOffset(version: number): number | undefined {
  if (version === 0) {
    return 28;
  }
  if (version === 1) {
    return 44;
  }
  if (version === 2) {
    return 64;
  }
  return undefined;
}

/** esds boxes directly in the entry, plus those inside wave. undefined when a wave layout is broken. */
function findEsdsBoxes(options: FindEsdsOptions): Box[] | undefined {
  const found: Box[] = [];
  const direct = findBox(options.children, { boxType: "esds" });
  if (direct !== undefined) {
    found.push(direct);
  }
  const waveBox = findBox(options.children, { boxType: "wave" });
  if (waveBox === undefined) {
    return found;
  }
  const waveChildren = childBoxes(waveBox.payload, { budget: options.context.budget });
  if (waveChildren === undefined) {
    return undefined;
  }
  const waveEsds = findBox(waveChildren, { boxType: "esds" });
  if (waveEsds !== undefined) {
    found.push(waveEsds);
  }
  return found;
}
