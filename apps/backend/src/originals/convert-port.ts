import { ErrorCode } from "@ekrooh/bare/core";
import { type ConvertArgs, type ConvertResult, convertSpecs } from "@justus/core";
import { isTextJSON } from "../membership/records.ts";

export type ConvertJob = ConvertArgs;
export type ConvertAnswer = ConvertResult["result"];
export type HostConvert = (job: ConvertJob) => Promise<ConvertAnswer>;

/** The runtime's call to the phone, by plugin id and event name. Undefined when there is no phone. */
export type InvokeOnHost = (
  call: { pluginId: string; name: string; timeoutMs: number },
  args: ConvertArgs,
) => Promise<HostReply | undefined>;

export interface HostReply {
  result?: unknown;
  error?: { code: string };
}

const ANSWERS: readonly ConvertAnswer[] = ["made", "cannot", "later"];

/**
 * Asks the phone for a JPEG (`convertSpecs.toJpeg`). A call that ran out of time or was cut off is `later`; no phone,
 * one without a converter and an unknown answer are `cannot`.
 */
export function createHostConvert(invokeOnHost: InvokeOnHost): HostConvert {
  const { pluginId, name, hostTimeoutMs } = convertSpecs.toJpeg;
  const call = { pluginId, name, timeoutMs: hostTimeoutMs };
  return (job) => invokeOnHost(call, job).then(readAnswer, () => "later");
}

function readAnswer(reply: HostReply | undefined): ConvertAnswer {
  if (reply?.error?.code === ErrorCode.TIMEOUT) return "later";
  const result = isTextJSON(reply?.result) ? reply.result.result : undefined;
  return ANSWERS.find((known) => known === result) ?? "cannot";
}
