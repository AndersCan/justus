import { describe, expect, test } from "vite-plus/test";
import { copy } from "../copy/copy";
import { showsAppNav } from "./onboarding-machine";

describe("App lock failure text on the Lock Justus? step", () => {
  test("is shown where Settings is reachable, so it does not tell the person to try there", () => {
    // The welcome step hides the app nav, so Settings is not reachable from this screen.
    expect(showsAppNav("welcome", "offeringAppLock")).toBe(false);
    expect(copy("onboarding.couldn_t_turn_on_app")).not.toMatch(/Try again in Settings/);
  });
});
