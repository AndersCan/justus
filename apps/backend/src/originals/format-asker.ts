import type { Clock } from "@mantaq/core";
import type { Drive } from "../ports/drive-store.ts";
import type { ConvertAnswer } from "./convert-port.ts";
import type { FormatAsk, FormatMade, FormatNo, WantedFormat } from "./format-messages.ts";
import type { OriginalRef } from "./open-original.ts";

/** A JPEG made from an original, checked and whole on this phone. */
export interface MadeFile {
  drive: Drive;
  path: string;
  bytes: number;
}

/** A connected phone that has the original and whose owner may add photos to the album. */
export interface MakerPhone {
  conn: number;
  identity: string;
}

export interface FormatAskerDeps {
  clock: Clock;
  /** This phone's own converter, tried before any other phone. */
  convertHere(photo: OriginalRef): Promise<MadeFile | ConvertAnswer>;
  /** Connected makers now, in any order. */
  makers(photo: OriginalRef): MakerPhone[];
  /** Calls `listener` when a phone connects or disconnects. Returns a stop function. */
  onPhonesChanged(listener: () => void): () => void;
  send(conn: number, ask: FormatAsk): void;
  discoveryKeysOf(photo: OriginalRef): { album: string; drive: string };
  newAskId(): string;
  /** Orders the makers: lowest hash(photo + identity) first. */
  hash(text: string): string;
  /** Fetches the file from the maker's drive and checks it; undefined when it may not be shown as the photo. */
  takeMade(
    photo: OriginalRef,
    made: FormatMade & { identity: string },
  ): Promise<MadeFile | undefined>;
  /** (maker, photo) pairs that said `no` or `cannot`, kept until the app is updated. */
  refusals: { has(pair: string): boolean; add(pair: string): void };
  /** `waiting`: a phone is asked. `nobody`: every one said no; asked again when another connects. */
  onState(photo: OriginalRef, state: "waiting" | "nobody"): void;
}

export interface FormatAsker {
  /** Resolves with the JPEG, or with undefined once `isWanted` is false. One `askForFormatMachine` per photo. */
  want(
    photo: OriginalRef,
    options: { format: WantedFormat; isWanted(): boolean },
  ): Promise<MadeFile | undefined>;
  /** An answer from a proven sender. One nobody waits for, or from another phone than the one asked, is ignored. */
  received(sender: string, message: FormatMade | FormatNo): void;
}

/** Asks for a photo in a format this phone can show: this phone first, then one phone at a time. */
export function createFormatAsker(_deps: FormatAskerDeps): FormatAsker {
  throw new Error("not built yet");
}
