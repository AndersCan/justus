import path from "node:path";
import { describe, expect, test } from "vite-plus/test";
import { CoreError } from "@ekrooh/bare/core";
import { createFakeFiles } from "../../test/fakes/fake-files";
import { createDevicePrefsPlugin } from "./plugin";
import { createDevicePrefsStore, type DevicePrefsStore } from "./store";

type Call = { event: string; args: Record<string, unknown> };

function invoke(store: DevicePrefsStore, call: Call) {
  const adapter = createDevicePrefsPlugin({ store }).runtimes.bare;
  if (!adapter?.invoke) throw new Error("no invoke adapter");
  return adapter.invoke(call.event, call.args, { runtime: "bare", payload: new Uint8Array() });
}

describe("justus.prefs plugin", () => {
  test("write then read round-trip through the store", async () => {
    const store = createDevicePrefsStore({ dir: "/prefs", files: createFakeFiles(), paths: path });
    const args = { key: "terms-accepted", value: "1" };
    expect(await invoke(store, { event: "prefs.write", args })).toEqual([null, {}]);
    expect(await invoke(store, { event: "prefs.read", args: {} })).toEqual([
      null,
      { values: { "terms-accepted": "1" } },
    ]);
  });

  test("store errors pass through", async () => {
    const failure = new CoreError("justus.prefs/unsupported-version", "no");
    const store: DevicePrefsStore = { read: () => [failure, null], write: () => [failure, null] };
    const args = { key: "theme", value: "dark" };
    expect(await invoke(store, { event: "prefs.read", args: {} })).toEqual([failure, null]);
    expect(await invoke(store, { event: "prefs.write", args })).toEqual([failure, null]);
  });
});
