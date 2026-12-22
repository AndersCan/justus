import { cases } from "./contracts/video-media.contract.ts";
import { nodeRouteServer, type NodeRouteServer } from "./node-video-client.ts";
import { makeCheck } from "./p2p-scenarios.ts";
import { realDriveWorlds } from "./real-peers.ts";
import { afterAll, beforeAll, describe, it } from "vite-plus/test";

describe("videos from another phone over node http", () => {
  let worlds: Awaited<ReturnType<typeof realDriveWorlds>>;
  let server: NodeRouteServer;

  beforeAll(async () => {
    worlds = await realDriveWorlds();
    server = await nodeRouteServer();
  });
  afterAll(async () => {
    await server.close();
    await worlds.destroy();
  });

  for (const c of cases) {
    it(c.name, { timeout: 30_000 }, () =>
      c.run({ drives: worlds.world(), server, get: server.get }, makeCheck()),
    );
  }
});
