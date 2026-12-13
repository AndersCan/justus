import { describe, expect, test } from "vite-plus/test";
import { pruneWaitingPutAway, type PutAwayAsks, putAwayFits } from "./add-ask.ts";

function keyOf(index: number) {
  return index.toString(16).padStart(64, "0");
}

/** Asks put away long ago, none of them waiting now. 808 of them fill the put-away file to its cap. */
function staleAsks(count: number): PutAwayAsks {
  const asks: PutAwayAsks = {};
  for (let index = 1; index <= count; index++) asks[keyOf(index)] = 1_700_000_000_000 + index;
  return asks;
}

describe("put-away asks no longer waiting are dropped (#1255)", () => {
  test("without pruning, a new put-away does not fit once stale entries fill the file", () => {
    const stale = staleAsks(808);
    expect(putAwayFits(stale)).toBe(true);
    expect(putAwayFits({ ...stale, [keyOf(900)]: 1_800_000_000_000 })).toBe(false);
  });

  test("pruning keeps only the asks still waiting, so a new put-away fits", () => {
    const stale = staleAsks(808);
    const waitingKey = keyOf(1);
    const waitingAt = stale[waitingKey];
    const kept = pruneWaitingPutAway(stale, {
      isWaiting: (key, askedAt) => key === waitingKey && askedAt === waitingAt,
    });
    expect(kept).toEqual({ [waitingKey]: waitingAt });
    expect(putAwayFits({ ...kept, [keyOf(900)]: 1_800_000_000_000 })).toBe(true);
  });

  test("an entry whose ask was made again with a new askedAt is not waiting and is dropped", () => {
    const key = keyOf(7);
    const kept = pruneWaitingPutAway(
      { [key]: 100 },
      {
        isWaiting: (waitingKey, askedAt) => waitingKey === key && askedAt === 200,
      },
    );
    expect(kept).toEqual({});
  });
});
