import { expect, test } from "vite-plus/test";
import { contextKeyDiff, screensCovered } from "./join-screens-lib.ts";

// Fixture from #1125: a drawing that covers 15.5026 screens at 16px.
const roundTrip = {
  style: "--graph-floor: 133.26rem; --graph-cap: 1000em;",
  svgWidth: 1000,
  svgHeight: 1000,
};

test("a Context panel that lacks a runtime key is flagged (#1178)", () => {
  expect(contextKeyDiff({ error: "", asks: {}, page: 0 }, ["error", "asks"])).toEqual({
    missing: ["page"],
    extra: [],
  });
});

test("a Context panel that shows a key the runtime lacks is flagged (#1178)", () => {
  expect(contextKeyDiff({ error: "", asks: {} }, ["error", "asks", "page"])).toEqual({
    missing: [],
    extra: ["page"],
  });
});
