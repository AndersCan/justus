import { type ConvertArgs, type ConvertResult, convertSpecs } from "@justus/core";
import { isTextJSON } from "../membership/records.ts";

export type ConvertJob = ConvertArgs;
export type ConvertAnswer = ConvertResult["result"];
export type HostConvert = (job: ConvertJob) => Promise<ConvertAnswer>;

/** The runtime's call to the phone, by plugin id and event name. */
export type InvokeOnHost = (
  call: { pluginId: string; name: string; timeoutMs: number },
  args: ConvertArgs,
) => Promise<unknown>;

const ANSWERS: readonly ConvertAnswer[] = ["made", "cannot", "later"];

/** Asks the phone for a JPEG (`convertSpecs.toJpeg`). No phone, an error, an unknown answer or a timeout is `cannot`. */
export function createHostConvert(invokeOnHost: InvokeOnHost): HostConvert {
  const { pluginId, name, hostTimeoutMs } = convertSpecs.toJpeg;
  const call = { pluginId, name, timeoutMs: hostTimeoutMs };
  return (job) =>
    Promise.resolve()
      .then(() => invokeOnHost(call, job))
      .then(readAnswer, () => "cannot");
}

function readAnswer(reply: unknown): ConvertAnswer {
  const result = isTextJSON(reply) ? reply.result : undefined;
  return ANSWERS.find((known) => known === result) ?? "cannot";
}
