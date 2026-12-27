import { isHexKey, isTextJSON } from "../membership/records.ts";
import { heldPath } from "../photos/holders.ts";

/** The most photos one ask names; more go in the next ask. */
export const MAX_ASKED_IDS = 200;
const MAX_ASK_LENGTH = 64;

/** "Do you have these originals whole, and will you keep them?" `album` is the discovery key of the album's key. */
export type HoldAsk = { kind: "holdAsk"; album: string; ask: string; ids: string[] };
/** The ones the sender has and is not clearing itself; the others are left out. */
export type HoldAnswer = { kind: "holdAnswer"; album: string; ask: string; ids: string[] };

function parseIds(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_ASKED_IDS) return undefined;
  const named: unknown[] = value;
  const ids: string[] = [];
  for (const id of named) {
    if (typeof id !== "string" || heldPath(id) === undefined) return undefined;
    ids.push(id);
  }
  return ids;
}

/**
 * A hold message off the wire, or undefined when it is malformed: a wrong type, an `album` that is not 64 hex,
 * an `ask` that is empty or over 64 characters, more than `MAX_ASKED_IDS` ids, or an id that is not safe in a path.
 */
export function parseHoldMessage(value: unknown): HoldAsk | HoldAnswer | undefined {
  if (!isTextJSON(value)) return undefined;
  const { kind, album, ask } = value;
  if (kind !== "holdAsk" && kind !== "holdAnswer") return undefined;
  if (typeof album !== "string" || !isHexKey(album)) return undefined;
  if (typeof ask !== "string" || ask === "") return undefined;
  if (ask.length > MAX_ASK_LENGTH) return undefined;
  const ids = parseIds(value.ids);
  return ids && { kind, album: album.toLowerCase(), ask, ids };
}

export interface AnswerHoldAskDeps {
  /** The asker proved who they are and is in that album now. */
  isAskerInAlbum(album: string): boolean;
  /** Every byte is on this phone, its note is written, and it is not on the cleared list. */
  isHeld(album: string, id: string): Promise<boolean>;
}

/** The answer to an ask, or undefined when the asker gets none: somebody not in the album learns nothing. A photo that could not be looked at is left out. */
export async function answerHoldAsk(
  message: HoldAsk,
  deps: AnswerHoldAskDeps,
): Promise<HoldAnswer | undefined> {
  const { album, ask, ids } = message;
  if (!deps.isAskerInAlbum(album)) return undefined;
  const held: string[] = [];
  for (const id of ids) {
    const isHeld = await deps.isHeld(album, id).catch(() => false);
    if (isHeld) held.push(id);
  }
  return { kind: "holdAnswer", album, ask, ids: held };
}
