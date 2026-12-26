import type { CoreError, Either, InvokeEnvelope } from "@ekrooh/bare/core";

/** The last call that failed with a given message, and when it failed. */
export interface FailedCall {
  call: string;
  at: number;
}

export interface FailedCalls {
  /** Remembers that `call` failed with `message`; the newest record wins. */
  record(message: string, call: string): void;
  /** The call behind a failure message, if it is still remembered. */
  find(message: string): FailedCall | undefined;
}

/** A bounded memory of failed calls, keyed by the failure message shown to people.
 * Past `limit` entries the oldest one is dropped. */
export function createFailedCalls(now: () => number, limit = 20): FailedCalls {
  const entries = new Map<string, FailedCall>();
  return {
    record(message, call) {
      entries.delete(message);
      entries.set(message, { call, at: now() });
      while (entries.size > limit) {
        const oldest = entries.keys().next().value;
        if (oldest === undefined) break;
        entries.delete(oldest);
      }
    },
    find(message) {
      return entries.get(message);
    },
  };
}

export const failedCalls = createFailedCalls(Date.now);

/** Runs one plugin invoke and records it in `failed` when it fails, either as an
 * `[error, null]` tuple or as a rejection. The result is returned unchanged; a
 * rejection is rethrown as it was. */
export interface InvokeRecordedOptions<E, R> {
  failed: Pick<FailedCalls, "record">;
  envelope: E;
  run: (envelope: E) => Promise<Either<CoreError, R>>;
}

export async function invokeRecorded<E extends Pick<InvokeEnvelope, "pluginId" | "event">, R>(
  options: InvokeRecordedOptions<E, R>,
): Promise<Either<CoreError, R>> {
  const { failed, envelope, run } = options;
  const call = `${envelope.pluginId}/${envelope.event}`;
  const result = await run(envelope).catch((error: unknown) => {
    failed.record(error instanceof Error ? error.message : String(error), call);
    throw error;
  });
  if (result[0]) failed.record(result[0].message, call);
  return result;
}
