import type { Snapshot } from "@mantaq/core";

/** Safe runner for an async invoke inside a mantaq effect: models rejections
 * as failure events instead of unhandled rejections (which would wedge the
 * machine in a busy state). Returns the promise so effects hand it to mantaq —
 * `settled()` then tracks the invoke instead of resolving early. */
export function runInvoke(
  signal: AbortSignal,
  work: () => Promise<[unknown, unknown]>,
  onSuccess: (result: unknown) => void,
  onFailure: (message: string) => void,
): Promise<void> {
  return (async () => {
    let outcome: [unknown, unknown];
    try {
      outcome = await work();
    } catch (e) {
      if (signal.aborted) return;
      onFailure(e instanceof Error ? e.message : String(e));
      return;
    }
    if (signal.aborted) return;
    const [err, result] = outcome;
    if (err) onFailure(err instanceof Error ? err.message : "unknown error");
    else onSuccess(result);
  })();
}

/** An answer from the backend: `[error, nothing]`, or `[nothing, result]`. */
export type Reply<R> =
  | readonly [{ message: string; code?: string }, unknown]
  | readonly [null | undefined, R];

/** Why a call failed. `code` is "" when the error carries none. */
export interface Why {
  message: string;
  code: string;
}

/** Where an effect hears that its state was left, and where it sends its events. */
interface AskInput<Sent> {
  signal: AbortSignal;
  emit(event: Sent): void;
}

/** One call and the event each outcome becomes; undefined when the machine has nothing to hear. */
interface Question<R, Sent> {
  ask(): Promise<Reply<R>>;
  done(result: R): Sent | undefined;
  /** An error reply and a rejection alike. */
  failed(why: Why): Sent | undefined;
}

/** The error's code, or "" when it carries none. */
export function codeOf(error: unknown): string {
  const hasCode = typeof error === "object" && error !== null && "code" in error;
  return hasCode && typeof error.code === "string" ? error.code : "";
}

/**
 * Asks the backend inside a mantaq effect and emits what came of it. A rejection counts as a
 * failed call, so it cannot wedge the machine in a busy state. Nothing is emitted once the state
 * was left. Return the promise from the effect: `settled()` waits for it.
 */
export async function askBackend<R, Sent>(
  input: AskInput<Sent>,
  question: Question<R, Sent>,
): Promise<void> {
  let reply: Reply<R>;
  try {
    reply = await question.ask();
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    reply = [{ message, code: codeOf(error) }, undefined];
  }
  if (input.signal.aborted) return;
  const [error, result] = reply;
  const event = error
    ? question.failed({ message: error.message, code: codeOf(error) })
    : question.done(result);
  if (event !== undefined) input.emit(event);
}

/** Maps an actor snapshot to its state name, normalising anything not in `states`
 * (mantaq's universal `__error` state included) to "__error" — the shared safety
 * net every state atom in this app uses. */
export function stateNameOf<TState extends string>(states: readonly TState[]) {
  const known = new Set<string>(states);
  return (snapshot: Snapshot<unknown>): TState | "__error" =>
    (known.has(snapshot.path[0] as string) ? snapshot.path[0] : "__error") as TState | "__error";
}

/** Extracts mantaq's universal error state (`__error` — the machine is dead,
 * every later `send` is a no-op) from a snapshot; null while the machine is
 * alive. The UI must not offer Retry for a fatal machine — it can only reload. */
export function fatalErrorOf(snapshot: Snapshot<unknown>): { message: string } | null {
  const error = snapshot.error;
  if (!error) return null;
  const detail = error.error instanceof Error ? error.error.message : String(error.error);
  return { message: `Internal error (${error.reason}): ${detail}` };
}

/** Calls `fn(next, prev)` when the actor's state name changes (like an atom
 * listener). Not called on subscribe. Built on `change` rather than
 * `transition` because a dying actor emits no transition. */
export function onStateChange<S extends string>(
  actor: {
    snapshot(): Snapshot<unknown>;
    on(event: "change", options: { fn: (snapshot: Snapshot<unknown>) => void }): () => void;
  },
  states: readonly S[],
  fn: (next: S | "__error", prev: S | "__error") => void,
): () => void {
  const nameOf = stateNameOf<S>(states);
  let last = nameOf(actor.snapshot());
  return actor.on("change", {
    fn: (snapshot) => {
      const next = nameOf(snapshot);
      if (next === last) return;
      const prev = last;
      last = next;
      fn(next, prev);
    },
  });
}
