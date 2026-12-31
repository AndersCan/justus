import { definePlugin } from "@ekrooh/bare/core";
import { peerSpecs } from "@justus/core";
import type { PeerLinks } from "./peer-links";

interface PeersPluginDeps {
  links: Pick<PeerLinks, "report">;
}

/** The `justus.peers` plugin: whom this phone reaches, and why not. */
export function createPeersPlugin(deps: PeersPluginDeps) {
  return definePlugin("justus.peers", peerSpecs, {
    capabilities: ["peers"],
    invoke: {
      report: async () => [null, await deps.links.report()],
    },
  });
}
