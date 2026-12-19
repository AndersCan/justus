import { definePlugin, err } from "@ekrooh/bare/core";
import { BlockError, blockSpecs } from "@justus/core";
import type { BlocksStore } from "./blocks-store";
import { isHexKey } from "./membership/records";

/** The `justus.blocks` plugin: the people this phone has blocked. */
export function createBlocksPlugin(deps: {
  store: BlocksStore;
  ownIdentity: () => string | undefined;
}) {
  return definePlugin("justus.blocks", blockSpecs, {
    capabilities: ["blocks"],
    invoke: {
      list: async () => {
        const [e, blocked] = deps.store.list();
        return e ? [e, null] : [null, { blocked }];
      },
      add: async (args) => {
        if (!isHexKey(args.identity)) {
          return err(BlockError.INVALID_KEY, "identity must be 64 hex characters");
        }
        const own = deps.ownIdentity();
        if (own !== undefined && own.toLowerCase() === args.identity.toLowerCase()) {
          return err(BlockError.SELF, "you cannot block yourself");
        }
        const [e, blocked] = await deps.store.add(args.identity, args.name);
        return e ? [e, null] : [null, { blocked }];
      },
      remove: async (args) => {
        const [e, result] = await deps.store.remove(args.identity);
        return e ? [e, null] : [null, result];
      },
    },
  });
}
