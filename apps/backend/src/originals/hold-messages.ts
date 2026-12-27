/** The most photos one ask names; more go in the next ask. */
export const MAX_ASKED_IDS = 200;

/** "Do you have these originals whole, and will you keep them?" `album` is the discovery key of the album's key. */
export type HoldAsk = { kind: "holdAsk"; album: string; ask: string; ids: string[] };
/** The ones the sender has and is not clearing itself; the others are left out. */
export type HoldAnswer = { kind: "holdAnswer"; album: string; ask: string; ids: string[] };

/**
 * A hold message off the wire, or undefined when it is malformed: a wrong type, an `album` that is not 64 hex,
 * an `ask` over 64 characters, more than `MAX_ASKED_IDS` ids, or an id that is not safe in a path.
 */
export function parseHoldMessage(_value: unknown): HoldAsk | HoldAnswer | undefined {
  throw new Error("not built yet");
}

export interface AnswerHoldAskDeps {
  /** The asker proved who they are and is in that album now. */
  isAskerInAlbum(album: string): boolean;
  /** Every byte is on this phone, its note is written, and it is not on the cleared list. */
  isHeld(album: string, id: string): Promise<boolean>;
}

/** The answer to an ask, or undefined when the asker gets none: somebody not in the album learns nothing. */
export function answerHoldAsk(
  _ask: HoldAsk,
  _deps: AnswerHoldAskDeps,
): Promise<HoldAnswer | undefined> {
  return Promise.reject(new Error("not built yet"));
}
