import { invokeEvent, type EventSpec } from "@ekrooh/bare/core";
import type { Blocked } from "./types";

/** Local, never replicated: the people this phone has blocked, keyed by identity key. */
const BLOCKS_TIMEOUT_MS = 5_000;

export const blockSpecs = {
  list: {
    pluginId: "justus.blocks",
    name: "blocks.list",
    args: {} as Record<string, never>,
    result: {} as { blocked: Blocked[] },
  },
  add: {
    pluginId: "justus.blocks",
    name: "blocks.add",
    args: {} as { identity: string; name: string },
    result: {} as { blocked: Blocked },
  },
  remove: {
    pluginId: "justus.blocks",
    name: "blocks.remove",
    args: {} as { identity: string },
    result: {} as { removed: boolean },
  },
} as const satisfies Record<string, EventSpec<any, any>>;

export const blockEvents = {
  list() {
    return invokeEvent(blockSpecs.list, {}, null, BLOCKS_TIMEOUT_MS);
  },
  add(identity: string, name: string) {
    return invokeEvent(blockSpecs.add, { identity, name }, null, BLOCKS_TIMEOUT_MS);
  },
  remove(identity: string) {
    return invokeEvent(blockSpecs.remove, { identity }, null, BLOCKS_TIMEOUT_MS);
  },
};
