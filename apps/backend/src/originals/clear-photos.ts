import type { ClearProgress, ClearResult } from "@justus/core";
import type { Clock } from "@mantaq/core";
import type { Drive } from "../ports/drive-store.ts";
import type { ClearedList, ClearedRef } from "./cleared-list.ts";
import type { HoldAnswer, HoldAsk } from "./hold-messages.ts";

/** A connected phone whose owner proved who they are and is in the album. */
export interface AskablePhone {
  conn: number;
  identity: string;
}

export interface ClearPhotosDeps {
  clock: Clock;
  cleared: ClearedList;
  /** The discovery key of the album's key, as the ask names it. */
  album: string;
  newAskId(): string;
  phones(): AskablePhone[];
  /** What it returns says nothing about arrival: only an answer counts. */
  send(conn: number, ask: HoldAsk): void;
  /** Calls `listener` with each answer whose sender is proven and in the album now. Returns a stop function. */
  onAnswer(listener: (answer: HoldAnswer) => void): () => void;
  fileOf(ref: ClearedRef): { drive: Drive; path: string } | undefined;
  withdrawNote(ref: ClearedRef): Promise<void>;
  putNoteBack(ref: ClearedRef): Promise<void>;
  /** Ends its route and its download on this phone. */
  stopUsing(ref: ClearedRef): void;
  giveSpaceBack(): Promise<"given" | "owed">;
  onProgress(progress: ClearProgress): void;
}

/**
 * Takes originals of one album off this phone, in rounds of `MAX_ASKED_IDS`, each run by `clearPhotosMachine`.
 * A photo goes only after another phone said yes in this round. One sent in the last 10 s (`sentWithin`) or still
 * read (`clearWhenIdle` "busy") is kept as `inUse`; one without a yes as `nobodyConfirmed`. Space is given back
 * once, after the last round; when it is "owed" the list remembers it.
 */
export function clearPhotos(
  _refs: readonly ClearedRef[],
  _deps: ClearPhotosDeps,
): Promise<ClearResult> {
  return Promise.reject(new Error("not built yet"));
}
