import type { AnyActor } from "@mantaq/core";
import { onOutput } from "@mantaq/sugar";

/** Where a walk ended, what that state holds, and what the machine told the app on the way. */
export interface WalkEnd {
  state: string;
  payload?: unknown;
  told: string[];
}

/** Listens to an actor from now on; the answer says where its walk stands. */
export function watchWalk<Context>(actor: AnyActor<Context>): () => WalkEnd {
  const told: string[] = [];
  onOutput(actor, (output) => told.push(output.type));
  return () => ({ state: actor.state.name, payload: actor.snapshot().payload, told });
}
