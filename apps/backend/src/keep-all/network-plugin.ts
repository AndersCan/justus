import { definePlugin } from "@ekrooh/bare/core";
import { networkSpecs } from "@justus/core";

/** `justus.network` stub: declares the host-only events and has no handlers, so the router hands each invoke to the native host. */
export function createNetworkPluginStub() {
  return definePlugin("justus.network", networkSpecs, { capabilities: ["network"] });
}
