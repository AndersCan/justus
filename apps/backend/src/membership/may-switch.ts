interface FollowRequest {
  code: string;
  /** Local id of the album the request moves. */
  replaces?: string;
  /** Share key of the drives the request leads to, once it is accepted. */
  shareKey?: string;
}

export interface SwitchQuestion {
  /** The request being joined. */
  code: string;
  albumId: string;
  /** Requests in the order they were made. */
  asks: readonly FollowRequest[];
  /** Share key of the drives the album is on now. */
  currentKey: string | undefined;
}

/** Whether the join of a request may still swap the album's drives. A slow join can overlap a newer one:
 * going on once the newer one is done would take the phone back to drives the Admin left. */
export function maySwitch(question: SwitchQuestion): boolean {
  const { code, albumId, asks, currentKey } = question;
  let isRequested = false;
  for (const ask of asks) {
    if (ask.code === code) {
      isRequested = true;
      continue;
    }
    const isNewer = isRequested && ask.replaces === albumId;
    const isAlbumThere = currentKey !== undefined && ask.shareKey === currentKey;
    if (isNewer && isAlbumThere) return false;
  }
  return isRequested;
}
