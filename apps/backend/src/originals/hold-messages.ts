import { isHexKey, isTextJSON } from "../membership/records.ts";
import { heldPath } from "../photos/holders.ts";

/** The most photos one ask names; more go in the next ask. */
export const MAX_ASKED_IDS = 200;
const MAX_ASK_LENGTH = 64;

/**
 * An original as an ask names it. `drive` is the discovery key of the drive of whoever added it: somebody who came
 * back can have the same ids on a new drive, and a copy on the old one is no copy of these.
 */
export type AskedPhoto = { drive: string; id: string };

/** "Do you have these originals whole, and will you keep them?" `album` is the discovery key of the album's key. */
export type HoldAsk = { kind: "holdAsk"; album: string; ask: string; photos: AskedPhoto[] };
/** The ones the sender has and is not clearing itself; the others are left out. */
export type HoldAnswer = { kind: "holdAnswer"; album: string; ask: string; photos: AskedPhoto[] };

function parsePhotos(value: unknown): AskedPhoto[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_ASKED_IDS) return undefined;
  const named: unknown[] = value;
  const photos: AskedPhoto[] = [];
  for (const photo of named) {
    if (!isTextJSON(photo)) return undefined;
    const { drive, id } = photo;
    if (typeof drive !== "string" || !isHexKey(drive)) return undefined;
    if (typeof id !== "string" || heldPath(id) === undefined) return undefined;
    photos.push({ drive: drive.toLowerCase(), id });
  }
  return photos;
}

/**
 * A hold message off the wire, or undefined when it is malformed: a wrong type, an `album` or
 * `drive` that is not 64 hex, an `ask` that is empty or over 64 characters, more than `MAX_ASKED_IDS` photos, or an
 * id that is not safe in a path.
 */
export function parseHoldMessage(value: unknown): HoldAsk | HoldAnswer | undefined {
  if (!isTextJSON(value)) return undefined;
  const { kind, album, ask } = value;
  if (kind !== "holdAsk" && kind !== "holdAnswer") return undefined;
  if (typeof album !== "string" || !isHexKey(album)) return undefined;
  if (typeof ask !== "string" || ask === "") return undefined;
  if (ask.length > MAX_ASK_LENGTH) return undefined;
  const photos = parsePhotos(value.photos);
  return photos && { kind, album: album.toLowerCase(), ask, photos };
}

export interface AnswerHoldAskDeps {
  /** The asker proved who they are and is in that album now. */
  isAskerInAlbum(album: string): boolean;
  /** Every byte is on this phone, from that drive, its note is written, and it is not on the cleared list. */
  isHeld(album: string, photo: AskedPhoto): Promise<boolean>;
}

/** The answer to an ask, or undefined when the asker gets none: somebody not in the album learns nothing. A photo that could not be looked at is left out. */
export async function answerHoldAsk(
  message: HoldAsk,
  deps: AnswerHoldAskDeps,
): Promise<HoldAnswer | undefined> {
  const { album, ask, photos } = message;
  if (!deps.isAskerInAlbum(album)) return undefined;
  const held: AskedPhoto[] = [];
  for (const photo of photos) {
    const isHeld = await deps.isHeld(album, photo).catch(() => false);
    if (isHeld) held.push(photo);
  }
  return { kind: "holdAnswer", album, ask, photos: held };
}
