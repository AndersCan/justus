import { definePlugin } from "@ekrooh/bare/core";
import { prefsSpecs } from "@justus/core";
import type { DevicePrefsStore } from "./store";

interface DevicePrefsPluginOptions {
  store: DevicePrefsStore;
}

/** The `justus.prefs` plugin: the choices this phone keeps for itself. */
export function createDevicePrefsPlugin(options: DevicePrefsPluginOptions) {
  return definePlugin("justus.prefs", prefsSpecs, {
    capabilities: ["prefs"],
    invoke: {
      read: async () => {
        const [failure, values] = options.store.read();
        return failure ? [failure, null] : [null, { values }];
      },
      write: async (args) => options.store.write(args),
    },
  });
}
