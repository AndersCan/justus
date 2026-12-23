import { expect, it } from "vite-plus/test";
import { wasRemoved } from "./was-removed.ts";

const removals = { cleo: { name: "Cleo", at: 100 } };

it("an entry from before the removal counts as removed, also one that does not say when it was made", () => {
  expect(wasRemoved(removals, { identity: "cleo", addedAt: 50 })).toBe(true);
  expect(wasRemoved(removals, { identity: "cleo", addedAt: undefined })).toBe(true);
});

it("an entry made after the removal is someone let back in", () => {
  expect(wasRemoved(removals, { identity: "cleo", addedAt: 101 })).toBe(false);
});

it("a person nobody removed, or not known yet, does not count as removed", () => {
  expect(wasRemoved(removals, { identity: "nils", addedAt: 50 })).toBe(false);
  expect(wasRemoved(removals, { identity: undefined, addedAt: 50 })).toBe(false);
  expect(wasRemoved(undefined, { identity: "cleo", addedAt: 50 })).toBe(false);
});
