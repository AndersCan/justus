import { describe, expect, it } from "vite-plus/test";
import { chunkRanges } from "./chunk-ranges";
import { parseSampleTable } from "./sample-table";
import type { SampleTable } from "./sample-table-types";

/** Builds a box payload: 4 zero version/flags bytes, then big-endian u32 values. */
function payloadOf(numbers: number[]): Uint8Array {
  const bytes = new Uint8Array(4 + numbers.length * 4);
  const view = new DataView(bytes.buffer);
  for (const [index, value] of numbers.entries()) {
    view.setUint32(4 + index * 4, value >>> 0);
  }
  return bytes;
}

/** Turns [type, numbers] pairs into boxes, in order. */
function boxesFrom(pairs: [string, number[]][]): { type: string; payload: Uint8Array }[] {
  return pairs.map(([type, numbers]) => ({ type, payload: payloadOf(numbers) }));
}

const defaultBodies: Record<string, number[]> = {
  stts: [2, 2, 10, 1, 20],
  stsz: [0, 3, 100, 200, 300],
  stsc: [1, 1, 3, 1],
  stco: [1, 1000],
};

/** A 3-sample track (durations 10, 10, 20; sizes 100, 200, 300; one chunk). Undefined removes a table. */
function trackWith(
  changes: Record<string, number[] | undefined>,
): { type: string; payload: Uint8Array }[] {
  const bodies = { ...defaultBodies, ...changes };
  const present = Object.entries(bodies).filter(
    (pair): pair is [string, number[]] => pair[1] !== undefined,
  );
  return boxesFrom(present);
}

function parsed(changes: Record<string, number[] | undefined>): SampleTable | undefined {
  return parseSampleTable(trackWith(changes));
}

/** Every field except the tables map. */
function summary(table: SampleTable | undefined) {
  if (table === undefined) {
    return undefined;
  }
  return {
    samples: table.samples,
    duration: table.duration,
    bytes: table.bytes,
    firstOffset: table.firstOffset,
    longestKeyframeGap: table.longestKeyframeGap,
  };
}

function chunkTry(boxes: { type: string; payload: Uint8Array }[]): void {
  const table = parseSampleTable(boxes);
  if (table !== undefined) {
    chunkRanges(table);
  }
}

function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

describe("parseSampleTable", () => {
  it("parses a plain table with no stss as all keyframes", () => {
    expect(summary(parsed({}))).toEqual({
      samples: 3,
      duration: 40,
      bytes: 600,
      firstOffset: 0,
      longestKeyframeGap: 20,
    });
  });

  it("finds the longest keyframe gap across stts runs, including last keyframe to end", () => {
    const boxes = trackWith({
      stts: [3, 2, 10, 2, 30, 2, 10],
      stsz: [10, 6],
      stsc: [1, 1, 6, 1],
      stco: [1, 5000],
      stss: [2, 1, 3],
    });
    expect(summary(parseSampleTable(boxes))).toEqual({
      samples: 6,
      duration: 100,
      bytes: 60,
      firstOffset: 0,
      longestKeyframeGap: 80,
    });
  });

  it("accepts a constant sample size", () => {
    expect(summary(parsed({ stsz: [10, 3] }))).toEqual({
      samples: 3,
      duration: 40,
      bytes: 30,
      firstOffset: 0,
      longestKeyframeGap: 20,
    });
  });

  it("rejects a constant size with count 4294967295", () => {
    expect(parsed({ stsz: [10, 4294967295] })).toBeUndefined();
  });

  it("rejects count mismatches between stts and stsz", () => {
    expect(parsed({ stts: [1, 2, 10] })).toBeUndefined();
    expect(parsed({ stsz: [0, 2, 100, 200] })).toBeUndefined();
  });

  it("rejects an stts entry with count 0", () => {
    expect(parsed({ stts: [2, 0, 10, 3, 20] })).toBeUndefined();
  });

  it("rejects an stsc whose first chunk is not 1", () => {
    expect(parsed({ stsc: [1, 2, 3, 1] })).toBeUndefined();
  });

  it("rejects an stsc that does not rise", () => {
    expect(parsed({ stsc: [2, 1, 2, 1, 1, 1, 1] })).toBeUndefined();
  });

  it("rejects an stsc that covers too few samples", () => {
    expect(parsed({ stsc: [1, 1, 2, 1] })).toBeUndefined();
  });

  it("rejects an stsc that covers too many samples", () => {
    expect(parsed({ stsc: [1, 1, 4, 1] })).toBeUndefined();
  });

  it("rejects an stsc third field other than 1", () => {
    expect(parsed({ stsc: [1, 1, 3, 2] })).toBeUndefined();
  });

  it("rejects an stss entry of 0", () => {
    expect(parsed({ stss: [1, 0] })).toBeUndefined();
  });

  it("rejects a falling stss", () => {
    expect(parsed({ stss: [2, 3, 1] })).toBeUndefined();
  });

  it("rejects an stss entry above the sample count", () => {
    expect(parsed({ stss: [1, 4] })).toBeUndefined();
  });

  it("rejects an stss that does not start at 1", () => {
    expect(parsed({ stss: [2, 2, 3] })).toBeUndefined();
  });

  it("keeps a negative ctts offset as signed", () => {
    const table = parseSampleTable(trackWith({ ctts: [1, 3, -5] }));
    expect(table?.firstOffset).toBe(-5);
  });

  it("rejects a co64 offset above 2^53", () => {
    expect(parsed({ stco: undefined, co64: [1, 2097153, 0] })).toBeUndefined();
  });

  it("rejects a duplicate table", () => {
    const boxes = [...trackWith({}), ...boxesFrom([["stco", [1, 1000]]])];
    expect(parseSampleTable(boxes)).toBeUndefined();
  });

  it("rejects a missing table", () => {
    expect(parsed({ stco: undefined })).toBeUndefined();
  });

  it("rejects both stco and co64", () => {
    expect(parsed({ co64: [1, 0, 1000] })).toBeUndefined();
  });

  it("rejects a table one byte too long", () => {
    const boxes = trackWith({});
    boxes[1] = { type: "stsz", payload: new Uint8Array([...boxes[1].payload, 0]) };
    expect(parseSampleTable(boxes)).toBeUndefined();
  });

  it("rejects zero samples", () => {
    expect(parsed({ stts: [0], stsz: [0, 0], stsc: [0], stco: [0] })).toBeUndefined();
  });

  it("rejects zero duration", () => {
    expect(parsed({ stts: [1, 3, 0] })).toBeUndefined();
  });

  it("returns exact chunk ranges for mixed stsc runs", () => {
    const table = parseSampleTable(
      trackWith({
        stts: [1, 4, 10],
        stsz: [10, 4],
        stsc: [2, 1, 2, 1, 2, 1, 1],
        stco: [3, 1000, 2000, 3000],
      }),
    );
    expect(table && chunkRanges(table)).toEqual([
      { start: 1000, end: 1020 },
      { start: 2000, end: 2010 },
      { start: 3000, end: 3010 },
    ]);
  });

  it("never throws on 3000 seeded single-byte changes", () => {
    const random = seededRandom(20261222);
    const base = trackWith({
      stts: [3, 2, 10, 2, 30, 2, 10],
      stsz: [10, 6],
      stsc: [1, 1, 6, 1],
      stco: [1, 5000],
      stss: [2, 1, 3],
      ctts: [1, 6, -5],
    });
    for (let round = 0; round < 3000; round += 1) {
      const boxes = base.map((box) => ({ type: box.type, payload: new Uint8Array(box.payload) }));
      const target = boxes[Math.floor(random() * boxes.length)];
      target.payload[Math.floor(random() * target.payload.length)] = Math.floor(random() * 256);
      expect(() => chunkTry(boxes)).not.toThrow();
    }
  });
});
