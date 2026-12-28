import type { Clock } from "@mantaq/core";
import type { Drive } from "../ports/drive-store.ts";
import type { FormatNoes } from "./format-noes.ts";
import type { FormatRefusals } from "./format-refusals.ts";
import type { FormatAsk, FormatMade, FormatNo, WantedFormat } from "./format-messages.ts";
import { type PhotoAsk, type SentAsk, startPhotoAsk } from "./format-photo-ask.ts";
import type { TakeMade } from "./format-take.ts";
import { type MadeFiles, photoKeyOf } from "./made-files.ts";
import type { OriginalRef } from "./open-original.ts";

/** A JPEG made from an original, checked and whole on this phone. */
export interface MadeFile {
  drive: Drive;
  path: string;
  bytes: number;
}

/** A connected phone that has the original. */
export interface MakerPhone {
  conn: number;
  identity: string;
  /** Whether its owner may add photos to the album. A Viewer's phone makes nothing for others, so it is never asked. */
  mayAdd: boolean;
  /** The photo is its owner's. */
  isAdder: boolean;
}

/**
 * `waiting`: another phone is asked. `later`: none could just now, and one of them is asked again after a while. `nobody`:
 * none can; the next one that connects is asked.
 */
export type AskState = "waiting" | "later" | "nobody";

export interface FormatAskerDeps {
  clock: Clock;
  /** This phone's own converter, tried before any other phone. `later` when the original is not here. */
  convertHere(photo: OriginalRef): Promise<MadeFile | "cannot" | "later">;
  /** The connected phones that have the original now, in any order. */
  makers(photo: OriginalRef): MakerPhone[];
  /** Calls `listener` when a phone connects or disconnects. Returns a stop function. */
  onPhonesChanged(listener: () => void): () => void;
  /** False when it did not go out. */
  send(conn: number, ask: FormatAsk): boolean;
  discoveryKeysOf(photo: OriginalRef): { album: string; drive: string };
  newAskId(): string;
  /** Orders the makers after the one whose photo it is: lowest hash(photo + identity) first. */
  hash(text: string): string;
  /** Fetches the file from the maker's drive and checks it. */
  takeMade: TakeMade;
  /** The same one as the maker's. */
  madeFiles: Pick<MadeFiles, "find" | "keep">;
  /** (maker, photo) pairs that said `cannot`, or sent a bad file, kept until the app is updated. */
  refusals: FormatRefusals;
  /** By maker and photo. */
  noes: FormatNoes;
  /** By maker: those that let their time run out without an answer. */
  silent: FormatNoes;
  onState(photo: OriginalRef, state: AskState): void;
}

export interface WantOptions {
  format: WantedFormat;
  isWanted(): boolean;
  /** Whether a JPEG of this size may be fetched for it. Any size when left out. */
  mayTake?: ((bytes: number) => boolean) | undefined;
}

export interface FormatAsker {
  /** Resolves with the JPEG, or with undefined once `isWanted` is false. One `askForFormatMachine` per photo. */
  want(photo: OriginalRef, options: WantOptions): Promise<MadeFile | undefined>;
  /** An answer from a proven sender. One nobody waits for, or from another phone than the one asked, is ignored. */
  received(sender: string, message: FormatMade | FormatNo): void;
}

/** Asks for a photo in a format this phone can show: this phone first, then one phone at a time. A Viewer's phone asks like any other. */
export function createFormatAsker(deps: FormatAskerDeps): FormatAsker {
  /** By photo: everybody who wants the same one shares an ask. */
  const asks = new Map<string, PhotoAsk>();
  /** By ask id: the asks that still wait for an answer. */
  const sent = new Map<string, SentAsk>();

  return {
    async want(photo, options: WantOptions) {
      const { format, isWanted, mayTake } = options;
      const kept = await deps.madeFiles.find(photo);
      if (kept !== undefined || !isWanted()) return kept;
      const key = photoKeyOf(photo);
      const ask =
        asks.get(key) ??
        startPhotoAsk(photo, { deps, format, sent, onEnd: () => asks.delete(key) });
      asks.set(key, ask);
      return ask.join({ isWanted, mayTake });
    },
    received(sender, message) {
      if (deps.silent.remove(sender)) for (const ask of asks.values()) ask.phoneAnswers(sender);
      const waiting = sent.get(message.ask);
      if (waiting?.phone !== sender) return;
      sent.delete(message.ask);
      waiting.answered(message);
    },
  };
}
