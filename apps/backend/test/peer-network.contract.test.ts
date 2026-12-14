import { cases } from "./contracts/peer-network.contract.ts";
import { fakePeerWorlds } from "./fakes/fake-world.ts";
import { makeCheck } from "./p2p-scenarios.ts";
import { describe, it } from "vite-plus/test";

describe("fake", () => {
  const worlds = fakePeerWorlds();

  for (const c of cases) {
    it(
      c.name,
      async () => {
        const world = worlds.world();
        try {
          await c.run(world, makeCheck());
        } finally {
          await world.close();
        }
      },
      30_000,
    );
  }
});
