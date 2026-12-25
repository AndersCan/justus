import * as core from "@justus/core";
import { expect, test } from "vite-plus/test";
import { isAllowedInKidMode, KID_MODE_EVENTS } from "./allowed-events";

/** Every event name in the `*Specs` that `@justus/core` exports. */
function coreEventNames(): string[] {
  return Object.entries(core)
    .filter(([name]) => name.endsWith("Specs"))
    .flatMap(([, specs]) =>
      Object.values(specs as Record<string, { name: string }>).map((spec) => spec.name),
    );
}

test("every event of the core contract is decided on: a new one fails here until someone does", () => {
  expect(Object.keys(KID_MODE_EVENTS).toSorted()).toEqual(coreEventNames().toSorted());
});

test("an unknown event is refused", () => {
  expect(isAllowedInKidMode({ event: "photos.somethingNew", args: {} })).toBe(false);
  expect(isAllowedInKidMode({ event: "toString", args: {} })).toBe(false);
});

test("the only choices that can be kept are Kid mode's own", () => {
  const allowed = core.DEVICE_PREF_KEYS.filter((key) =>
    isAllowedInKidMode({ event: "prefs.write", args: { key } }),
  );
  expect(allowed).toEqual(["kid-mode", "held-invite"]);
});
