import { type EventSpec, type InvokeEnvelope, invokeEvent } from "@ekrooh/bare/core";

/** `mobileData`: the phone pays for this connection by use, as on mobile data or a shared hotspot. */
export type NetworkStatus = { mobileData: boolean };

/** Reading it is local and fast; a host without the plugin must not leave the page waiting. */
const NETWORK_READ_TIMEOUT_MS = 5_000;

/** Fired on the page by the Android and iOS apps when the connection changes, with a `NetworkStatus` as its detail. */
export const NETWORK_CHANGED_EVENT = "justus:networkChanged";

/**
 * `justus.network`: answered by the Android and iOS apps only. The worklet registers a stub without
 * handlers, so the router hands the invoke to the native host.
 */
export const networkSpecs = {
  read: {
    pluginId: "justus.network",
    name: "network.read",
    args: {} as Record<string, never>,
    result: {} as NetworkStatus,
  },
} as const satisfies Record<string, EventSpec<any, any>>;

export const networkEvents = {
  read(): InvokeEnvelope<"network.read", Record<string, never>, NetworkStatus> {
    return invokeEvent(networkSpecs.read, {}, null, NETWORK_READ_TIMEOUT_MS);
  },
};
