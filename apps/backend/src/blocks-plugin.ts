import { definePlugin, err } from "@ekrooh/bare/core";
import { BlockError, type Blocked, blockSpecs } from "@justus/core";
import type { BlocksStore } from "./blocks-store";
import { isHexKey } from "./membership/records";

/** The `justus.blocks` plugin: the people this phone has blocked. */
export function createBlocksPlugin(deps: {
  store: BlocksStore;
  ownIdentity: () => string | undefined;
  /** Called after a block is added or removed, so the photo listing can update. */
  onChanged?: () => void;
  /** Runs before a block is lifted, while the person is still blocked. The page waits for it, so it must not wait for a phone. */
  onUnblock?: (options: { identity: string }) => Promise<void>;
  /** The same person's other phones, as far as this phone knows. */
  otherPhonesOf?: (identity: string) => string[];
}) {
  function withPhones(blocked: Blocked): Blocked {
    const otherPhones = deps.otherPhonesOf?.(blocked.identity) ?? [];
    return otherPhones.length > 0 ? { ...blocked, otherPhones } : blocked;
  }

  return definePlugin("justus.blocks", blockSpecs, {
    capabilities: ["blocks"],
    invoke: {
      list: async () => {
        const [e, blocked] = deps.store.list();
        return e ? [e, null] : [null, { blocked: blocked.map(withPhones) }];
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
        if (!e) deps.onChanged?.();
        return e ? [e, null] : [null, { blocked: withPhones(blocked) }];
      },
      remove: async (args) => {
        const { store, otherPhonesOf } = deps;
        // Each of the person's phones can have been blocked by itself.
        const phones = [args.identity, ...(otherPhonesOf?.(args.identity.toLowerCase()) ?? [])];
        if (phones.some((phone) => store.has(phone)))
          await deps.onUnblock?.({ identity: args.identity });
        const [e, result] = await store.remove(phones);
        if (!e && result.removed) deps.onChanged?.();
        return e ? [e, null] : [null, result];
      },
    },
  });
}
