/** Whether the start's purge of other people's drives of albums put away may run, and which records it reads. */

/** What the pass needs to know of one saved album. */
export interface AlbumKeysState {
  /** The album is encrypted: it has a keyring, album keys, damaged album keys, or an earlier drive with a key id. */
  encrypted: boolean;
  /** At least one album key of the album is held. */
  keyHeld: boolean;
  /** Some album key saved with the album cannot be read. */
  damaged: boolean;
}

export interface PurgeBlockedOptions {
  /** True when a saved album record could not be read at load. */
  droppedAtLoad: boolean;
}

/**
 * True when the pass must not run at all. An album on this phone can hide behind a key that cannot be read, is not
 * held, or was saved in a record that could not be read at load: its drives would look left behind.
 */
export function purgeBlocked(
  albums: readonly AlbumKeysState[],
  options: PurgeBlockedOptions,
): boolean {
  return options.droppedAtLoad || albums.some((a) => a.damaged || (a.encrypted && !a.keyHeld));
}

export interface GoneRecordPeople {
  kind: string;
  people?: unknown;
}

/** True for a record the pass does not read: its people are not known yet, so its drives cannot be told. */
export function peopleUnknown(gone: GoneRecordPeople): boolean {
  return gone.people === undefined && gone.kind !== "waitingForAdminToHearYouDeleted";
}

/** `run`, never twice at once: a call while it runs gets the run there is. */
export function oneRun(run: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | undefined;
  return () => {
    running ??= run().finally(() => {
      running = undefined;
    });
    return running;
  };
}
