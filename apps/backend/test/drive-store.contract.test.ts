import { cases } from "./contracts/drive-store.contract.ts";
import { fakeDriveWorlds } from "./fakes/fake-world.ts";
import { makeCheck } from "./p2p-scenarios.ts";
import { describe, it } from "vite-plus/test";

describe("fake", () => {
  const worlds = fakeDriveWorlds();

  for (const c of cases) {
    it(c.name, () => c.run(worlds.world(), makeCheck()), 30_000);
  }
});
