import { describe, it, expect } from "vite-plus/test";
import { parseAddAsk, parsePutAwayAsks } from "../../src/membership/add-ask.ts";

describe("parseAddAsk", () => {
  it("reads when the Viewer asked", () => {
    expect(parseAddAsk('{"askedAt":1700000000000}')).toEqual({ askedAt: 1700000000000 });
  });

  it("is no ask for a missing, malformed or unusable file", () => {
    for (const text of [null, "nope", "[]", "{}", '{"askedAt":"x"}', '{"askedAt":0}']) {
      expect(parseAddAsk(text)).toBeUndefined();
    }
  });
});

describe("parsePutAwayAsks", () => {
  const key = "ab".repeat(32);

  it("reads the put-away asks of version 1 and skips entries that are not usable", () => {
    const text = JSON.stringify({
      version: 1,
      asks: {
        [key]: 1700000000000,
        ["AB".repeat(32)]: 7,
        ["zz".repeat(32)]: 5,
        ["cd".repeat(32)]: -1,
        ["ef".repeat(32)]: 0,
      },
    });
    expect(parsePutAwayAsks(text)).toEqual({ [key]: 1700000000000, ["ab".repeat(32)]: 7 });
  });

  it("counts a missing, malformed or other-version file as none", () => {
    for (const text of [undefined, "nope", "[]", `{"version":2,"asks":{"${key}":1}}`]) {
      expect(parsePutAwayAsks(text)).toEqual({});
    }
  });
});
