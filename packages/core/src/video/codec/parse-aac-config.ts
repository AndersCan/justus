import { createBitReader } from "./bit-reader";
import { readU8 } from "../mp4/byte-fields";

/** Audio facts read from an esds box. spectralReplication is true for HE-AAC (SBR) and HE-AAC v2 (PS). */
export interface AacFacts {
  objectType: number;
  channels: number;
  sampleRate: number;
  spectralReplication: boolean;
}

/** Parses an esds payload (version and flags first). Returns undefined for anything malformed. */
export function parseEsds(payload: Uint8Array): AacFacts | undefined {
  const esBody = readDescriptor(payload, {
    tag: ES_DESCRIPTOR_TAG,
    start: ESDS_HEADER_LENGTH,
    limit: payload.length,
  });
  if (esBody === undefined) {
    return undefined;
  }
  const configStart = skipEsHeader(payload, esBody);
  if (configStart === undefined) {
    return undefined;
  }
  const config = readDescriptor(payload, {
    tag: DECODER_CONFIG_TAG,
    start: configStart,
    limit: esBody.end,
  });
  if (config === undefined) {
    return undefined;
  }
  if (readU8(payload, config.start) !== AAC_OBJECT_TYPE_INDICATION) {
    return undefined;
  }
  const specificStart = config.start + DECODER_CONFIG_FIXED_LENGTH;
  const specific = readDescriptor(payload, {
    tag: DECODER_SPECIFIC_TAG,
    start: specificStart,
    limit: config.end,
  });
  if (specific === undefined) {
    return undefined;
  }
  return parseAudioSpecificConfig(payload.subarray(specific.start, specific.end));
}

interface Span {
  start: number;
  end: number;
}

interface DescriptorQuery {
  tag: number;
  start: number;
  limit: number;
}

interface LengthQuery {
  start: number;
  limit: number;
}

interface LengthField {
  descriptorLength: number;
  bodyStart: number;
}

type BitReader = ReturnType<typeof createBitReader>;

const ESDS_HEADER_LENGTH = 4;
const ES_DESCRIPTOR_TAG = 3;
const DECODER_CONFIG_TAG = 4;
const DECODER_SPECIFIC_TAG = 5;
const AAC_OBJECT_TYPE_INDICATION = 0x40;
const DECODER_CONFIG_FIXED_LENGTH = 13;
const ES_HEADER_FIXED_LENGTH = 3;
const STREAM_DEPENDENCE_FLAG = 0x80;
const URL_FLAG = 0x40;
const OCR_FLAG = 0x20;
const MAX_LENGTH_BYTES = 4;
const OBJECT_TYPE_BITS = 5;
const ESCAPE_OBJECT_TYPE = 31;
const ESCAPE_OBJECT_TYPE_OFFSET = 32;
const ESCAPE_OBJECT_TYPE_BITS = 6;
const SAMPLE_RATE_INDEX_BITS = 4;
const ESCAPE_SAMPLE_RATE_INDEX = 15;
const EXPLICIT_SAMPLE_RATE_BITS = 24;
const CHANNEL_CONFIG_BITS = 4;
const SAMPLE_RATES = [
  96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350,
];
// Index 7 is the 7.1 layout, which decodes as 8 channels. Indexes 8 to 15 are reserved.
const CHANNEL_COUNTS = [0, 1, 2, 3, 4, 5, 6, 8];
const LC_OBJECT_TYPE = 2;
const SBR_OBJECT_TYPE = 5;
const PS_OBJECT_TYPE = 29;
const CORE_CODER_DELAY_BITS = 14;
const SYNC_EXTENSION_TYPE = 0x2b7;
const SYNC_EXTENSION_BITS = 11;
const EXTENSION_OBJECT_TYPE_BITS = 5;

function readDescriptor(bytes: Uint8Array, query: DescriptorQuery): Span | undefined {
  if (query.start >= query.limit || readU8(bytes, query.start) !== query.tag) {
    return undefined;
  }
  const length = readLength(bytes, { start: query.start + 1, limit: query.limit });
  if (length === undefined) {
    return undefined;
  }
  const end = length.bodyStart + length.descriptorLength;
  if (end > query.limit) {
    return undefined;
  }
  return { start: length.bodyStart, end };
}

function readLength(bytes: Uint8Array, query: LengthQuery): LengthField | undefined {
  let descriptorLength = 0;
  for (let count = 0; count < MAX_LENGTH_BYTES; count += 1) {
    const position = query.start + count;
    if (position >= query.limit) {
      return undefined;
    }
    const byte = readU8(bytes, position);
    descriptorLength = descriptorLength * 128 + (byte & 0x7f);
    if ((byte & 0x80) === 0) {
      return { descriptorLength, bodyStart: position + 1 };
    }
  }
  return undefined;
}

function skipEsHeader(bytes: Uint8Array, esBody: Span): number | undefined {
  if (esBody.end - esBody.start < ES_HEADER_FIXED_LENGTH) {
    return undefined;
  }
  const flags = readU8(bytes, esBody.start + 2);
  let position = esBody.start + ES_HEADER_FIXED_LENGTH;
  if ((flags & STREAM_DEPENDENCE_FLAG) !== 0) {
    position += 2;
  }
  if ((flags & URL_FLAG) !== 0) {
    position += 1 + readU8(bytes, position);
  }
  if ((flags & OCR_FLAG) !== 0) {
    position += 2;
  }
  return position <= esBody.end ? position : undefined;
}

function parseAudioSpecificConfig(bytes: Uint8Array): AacFacts | undefined {
  const reader = createBitReader(bytes);
  const objectType = readObjectType(reader);
  const sampleRate = readSampleRate(reader);
  const channels = readChannels(reader);
  const isComplete = sampleRate !== undefined && channels !== undefined;
  if (reader.overran() || !isComplete) {
    return undefined;
  }
  const spectralReplication =
    objectType === SBR_OBJECT_TYPE ||
    objectType === PS_OBJECT_TYPE ||
    hasSbrSyncExtension(reader, { objectType });
  return { objectType, channels, sampleRate, spectralReplication };
}

function readObjectType(reader: BitReader): number {
  const direct = reader.readBits(OBJECT_TYPE_BITS);
  if (direct !== ESCAPE_OBJECT_TYPE) {
    return direct;
  }
  return ESCAPE_OBJECT_TYPE_OFFSET + reader.readBits(ESCAPE_OBJECT_TYPE_BITS);
}

function readSampleRate(reader: BitReader): number | undefined {
  const index = reader.readBits(SAMPLE_RATE_INDEX_BITS);
  if (index === ESCAPE_SAMPLE_RATE_INDEX) {
    return reader.readBits(EXPLICIT_SAMPLE_RATE_BITS);
  }
  if (index >= SAMPLE_RATES.length) {
    return undefined;
  }
  return SAMPLE_RATES[index];
}

function readChannels(reader: BitReader): number | undefined {
  const configuration = reader.readBits(CHANNEL_CONFIG_BITS);
  if (configuration >= CHANNEL_COUNTS.length) {
    return undefined;
  }
  return CHANNEL_COUNTS[configuration];
}

interface HasSbrSyncExtensionOptions {
  objectType: number;
}

function hasSbrSyncExtension(reader: BitReader, options: HasSbrSyncExtensionOptions): boolean {
  if (options.objectType !== LC_OBJECT_TYPE) {
    return false;
  }
  skipGaSpecificConfig(reader);
  const syncType = reader.readBits(SYNC_EXTENSION_BITS);
  const extensionObjectType = reader.readBits(EXTENSION_OBJECT_TYPE_BITS);
  const sbrFlag = reader.readBits(1);
  const isSbrSync = syncType === SYNC_EXTENSION_TYPE && extensionObjectType === SBR_OBJECT_TYPE;
  return isSbrSync && sbrFlag === 1;
}

function skipGaSpecificConfig(reader: BitReader): void {
  reader.readBits(1);
  const dependsOnCoreCoder = reader.readBits(1);
  if (dependsOnCoreCoder === 1) {
    reader.readBits(CORE_CODER_DELAY_BITS);
  }
  reader.readBits(1);
}
