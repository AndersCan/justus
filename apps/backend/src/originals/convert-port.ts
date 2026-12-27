import type { ConvertArgs, ConvertResult } from "@justus/core";

export type ConvertJob = ConvertArgs;
export type ConvertAnswer = ConvertResult["result"];
export type HostConvert = (job: ConvertJob) => Promise<ConvertAnswer>;

/** The runtime's call to the phone, by plugin id and event name. */
export type InvokeOnHost = (
  call: { pluginId: string; name: string; timeoutMs: number },
  args: ConvertArgs,
) => Promise<unknown>;

/** Asks the phone for a JPEG (`convertSpecs.toJpeg`). No phone, an error, an unknown answer or a timeout is `cannot`. */
export function createHostConvert(_invokeOnHost: InvokeOnHost): HostConvert {
  throw new Error("not built yet");
}
