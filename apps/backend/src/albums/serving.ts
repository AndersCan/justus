/**
 * Which peer gets which core: finds the album a core belongs to, asks the rule
 * in `serve-rule.ts`, and remembers the answers so that a connection is only
 * closed when one of them changed.
 */
import type { MayServe } from "../ports/peer-network";
import type { P2pLog } from "../p2p-log";
import { type AlbumServing, decideServing, isOut } from "./serve-rule";

/** One album as this phone knows it now. */
export type ServingAlbum = {
  id: string;
  /** The same for two records of one album: put away, and joined again. */
  shareKey: string;
  /** This phone put the album away, and only owes its people some news. */
  isPutAway: boolean;
  /** An accepted ask, kept until joining ends. It knows only who accepted. */
  isJoining?: true;
  /** Every drive of the album, also earlier ones and this phone's own. Other drives come as another set: one is never changed. */
  drives: ReadonlySet<string>;
  /** The drives among them that this phone made for this album. No other album can have them. */
  ownDrives: ReadonlySet<string>;
  /** The drives among them of which this phone knows whose they are, also before the lists are read. */
  provenDrives: ReadonlySet<string>;
  /** Drives on the album's lists whose holder's identity is not known yet. */
  unknownHolders: ReadonlySet<string>;
  serving: AlbumServing;
  /**
   * Whether they get this drive though they are not served: it can be theirs, and then its first bytes from their
   * phone tell so, or their phone needs it to open theirs. When it is somebody else's after all, whoever left or was
   * removed can get what this phone has of that drive, until its owner's phone names it.
   */
  mayBringName?(identity: string, options: HolderOptions): boolean;
};

interface HolderOptions {
  drive: string;
}

export type ServingPorts = {
  /** This phone's identity drive, which everybody gets, also without a proof: it holds nothing of an album. */
  ownDriveKey(): string;
  /** This phone's drives for its waiting asks. They can be asked for before they are open, by whoever is Admin then. */
  askDriveKeys(): Iterable<string>;
  albums(): ServingAlbum[];
  discoveryKeyOf(driveKey: string): string;
  driveOfCore(discoveryKey: string): string | undefined;
  /** Whether the drive is of a new phone its person said no to: nothing on it is given on. */
  isRefusedDrive(driveKey: string): boolean;
  /** The phone that stands for this one now: itself, unless a new one took its place. */
  phoneNow(identity: string): string;
  /** Whether the drive is known to be that device's. */
  isHolder(identity: string, options: HolderOptions): boolean;
  /** Whose device this is: news about a person is news about each of their computers. */
  personOf(identity: string): string;
  /** Whose computer this was, when it is nobody's now: news about them is news about it too. */
  formerlyOf?(identity: string): readonly string[];
  /** Closes the connections with this identity, so they open again under the new answers. */
  servingChanged(identity: string): void;
  log: P2pLog;
};

export type Serving = {
  mayServe: MayServe;
  /** Something an answer rests on may have changed, for one identity or for everybody. Never throws. */
  mayHaveChanged(identity?: string): void;
  /** Closes the connections with removed people at once: until then they get what they asked for before. */
  cutOffRemoved(): void;
  /** Looks at every answer now, without waiting for the changes to settle. */
  lookAgain(): void;
  /** The last connection with this identity closed. */
  forget(identity: string): void;
  close(): void;
};

/** A burst of changes ends in one look at the answers. */
export const SERVING_SETTLE_MS = 300;
/** A burst that does not end is looked at this often. */
export const SERVING_SETTLE_MAX_MS = 2_000;

type ServingAsk = Parameters<MayServe>[0];

interface ReopenOptions {
  mustReopen: (identity: string, look: Look) => boolean;
}

/**
 * Every album as it is right now, built once for many answers. Only good while nothing else runs: it is
 * made anew for every ask and after every connection closed, and never kept for later.
 */
type Look = {
  albums: ServingAlbum[];
  /** The albums that decide on a drive, for the drives asked about in this look. */
  holding: Map<string, ServingAlbum[]>;
};

const EVERYBODY = Symbol("everybody");

export function createServing(ports: ServingPorts): Serving {
  const given = new Map<string, Map<string, boolean>>();
  /** Undefined for a key that cannot be a drive's. */
  const discoveryKeys = new Map<string, string | undefined>();
  /** A drive that left an album's lists stays under that album's rule until the app restarts. */
  const albumsOfDrive = new Map<string, Set<string>>();
  /** Album id to the set of its drives that is in `albumsOfDrive` already. */
  const remembered = new Map<string, ReadonlySet<string>>();
  /** The drives of `albumsOfDrive` by discovery key, except those still in `unindexed`. */
  const driveOfDiscoveryKey = new Map<string, string>();
  const unindexed: string[] = [];
  const loggedUnplaced = new Set<string>();
  const changed = new Set<string | typeof EVERYBODY>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let firstChangeAt = 0;

  function madeDiscoveryKey(driveKey: string): string | undefined {
    try {
      return ports.discoveryKeyOf(driveKey);
    } catch {
      // An album's list is written by its Admin, and can hold anything. It must not stop the other answers.
      return undefined;
    }
  }

  function discoveryKeyOf(driveKey: string): string | undefined {
    if (!discoveryKeys.has(driveKey)) discoveryKeys.set(driveKey, madeDiscoveryKey(driveKey));
    return discoveryKeys.get(driveKey);
  }

  function rememberDrives(albums: ServingAlbum[]): void {
    for (const { id, drives } of albums) {
      if (remembered.get(id) === drives) continue;
      remembered.set(id, drives);
      for (const drive of drives) {
        const ids = albumsOfDrive.get(drive);
        if (ids) {
          ids.add(id);
          continue;
        }
        albumsOfDrive.set(drive, new Set([id]));
        unindexed.push(drive);
      }
    }
  }

  function lookNow(): Look {
    const albums = ports.albums();
    rememberDrives(albums);
    return { albums, holding: new Map() };
  }

  /** The album drive with this discovery key. */
  function listedDriveOf(discoveryKey: string): string | undefined {
    for (const drive of unindexed.splice(0)) {
      const made = discoveryKeyOf(drive);
      if (made === undefined || driveOfDiscoveryKey.has(made)) continue;
      driveOfDiscoveryKey.set(made, drive);
    }
    return driveOfDiscoveryKey.get(discoveryKey);
  }

  /**
   * What the drives themselves prove comes first: an album's list is written by its Admin, who can name
   * the core of somebody else's photos there as if it were a drive.
   */
  function driveOf(discoveryKey: string): string | undefined {
    const placed = ports.driveOfCore(discoveryKey);
    if (placed !== undefined) return placed;
    const ownDrive = ports.ownDriveKey();
    if (discoveryKeyOf(ownDrive) === discoveryKey) return ownDrive;
    const listed = listedDriveOf(discoveryKey);
    if (listed !== undefined) return listed;
    return [...ports.askDriveKeys()].find((drive) => discoveryKeyOf(drive) === discoveryKey);
  }

  function holdingAmong(albums: ServingAlbum[], options: { drive: string }): ServingAlbum[] {
    const { drive } = options;
    const own = albums.filter(({ ownDrives }) => ownDrives.has(drive));
    if (own.length > 0) return own;
    const ids = albumsOfDrive.get(drive);
    return albums.filter(({ id }) => ids?.has(id));
  }

  /**
   * Once the album is saved, it decides instead of the ask that brought it. Joining can wait for what only
   * another member has, and the ask would refuse them.
   */
  function withoutSavedAsks(holding: ServingAlbum[]): ServingAlbum[] {
    const saved = holding.filter(({ isPutAway, isJoining }) => !isPutAway && !isJoining);
    const isSaved = new Set(saved.map(({ shareKey }) => shareKey));
    return holding.filter(({ isJoining, shareKey }) => !isJoining || !isSaved.has(shareKey));
  }

  function holdingOf(drive: string, look: Look): ServingAlbum[] {
    const known = look.holding.get(drive);
    if (known) return known;
    const holding = withoutSavedAsks(holdingAmong(look.albums, { drive }));
    look.holding.set(drive, holding);
    return holding;
  }

  /**
   * Every person has a drive of their own in each album, so a drive that two albums name is in one of them by a
   * false list. Nobody can tell which, so both must say yes, also when both seem to have the same Admin: a list
   * can name anybody as the next one. Only the records of one album count as one. There the album this phone has
   * now decides; of those it put away not each knows the people, so one yes is enough.
   */
  function isServedByAll(
    identity: string | undefined,
    { drive, holding }: HolderOptions & { holding: readonly ServingAlbum[] },
  ): boolean {
    function says(album: ServingAlbum): boolean {
      if (decideServing(identity, album.serving).isServed) return true;
      return identity !== undefined && album.mayBringName?.(identity, { drive }) === true;
    }
    const isHeld = new Set(holding.flatMap((each) => (each.isPutAway ? [] : [each.shareKey])));
    const putAway = new Map<string, boolean>();
    for (const each of holding) {
      if (!each.isPutAway && !says(each)) return false;
      if (!each.isPutAway || isHeld.has(each.shareKey)) continue;
      putAway.set(each.shareKey, putAway.get(each.shareKey) === true || says(each));
    }
    return [...putAway.values()].every(Boolean);
  }

  /**
   * An album whose lists were not looked for since the start can turn out to hold the drive too. Until then
   * another album's word is enough only for a drive of which this phone knows whose it is.
   */
  function mayBeInAnother(drive: string, look: Look): boolean {
    if (holdingOf(drive, look).some(({ provenDrives }) => provenDrives.has(drive))) return false;
    return look.albums.some(({ serving }) => !serving.areListsRead);
  }

  function isAskDrive(drive: string): boolean {
    return [...ports.askDriveKeys()].includes(drive);
  }

  function logUnplaced(discoveryKey: string): void {
    if (loggedUnplaced.has(discoveryKey)) return;
    loggedUnplaced.add(discoveryKey);
    ports.log("serving.unplaced", { core: discoveryKey.slice(0, 8) });
  }

  function decide(ask: ServingAsk, look: Look): boolean {
    const { identity, discoveryKey } = ask;
    const drive = driveOf(discoveryKey);
    if (drive === undefined) {
      logUnplaced(discoveryKey);
      return false;
    }
    if (ports.isRefusedDrive(drive)) return false;
    // Somebody's own identity drive holds their asks, so it goes to and from them also after a Remove.
    if (drive === ports.ownDriveKey() || drive === identity) return true;
    const holding = holdingOf(drive, look);
    if (holding.length === 0) return identity !== undefined && isAskDrive(drive);
    return (
      !mayBeInAnother(drive, look) &&
      isServedByAll(standInFor(identity, { drive }), { drive, holding })
    );
  }

  /**
   * A phone that was replaced gets nothing more, but what it wrote is still fetched from it. One answer is for both
   * ways, so for the drives it made itself it counts as the phone that took its place.
   */
  function standInFor(identity: string | undefined, options: HolderOptions): string | undefined {
    if (identity === undefined) return undefined;
    const now = ports.phoneNow(identity);
    return now !== identity && ports.isHolder(identity, options) ? now : identity;
  }

  function hasNewAnswer(identity: string, look: Look): boolean {
    const answers = given.get(identity) ?? [];
    return [...answers].some(([core, isServed]) => {
      return decide({ identity, discoveryKey: core }, look) !== isServed;
    });
  }

  /** Whether they were given a drive that a Remove now takes from them. */
  function hasRemovedDrive(identity: string, look: Look): boolean {
    const removing = look.albums.filter(({ serving }) => {
      return isOut(decideServing(identity, serving).reason);
    });
    if (removing.length === 0) return false;
    const answers = given.get(identity) ?? [];
    return [...answers].some(([core, isServed]) => {
      const drive = isServed ? driveOf(core) : undefined;
      if (drive === undefined || decide({ identity, discoveryKey: core }, look)) return false;
      return holdingAmong(removing, { drive }).length > 0;
    });
  }

  function reopen(identity: string): void {
    given.delete(identity);
    ports.log("serving.changed", { identity: identity.slice(0, 8) });
    ports.servingChanged(identity);
  }

  function reopenThose(identities: Iterable<string>, options: ReopenOptions): void {
    const { mustReopen } = options;
    let look: Look | undefined;
    for (const identity of identities) {
      if (!given.has(identity)) continue;
      look ??= lookNow();
      if (!mustReopen(identity, look)) continue;
      reopen(identity);
      // Closing a connection runs other code, which can change an album.
      look = undefined;
    }
  }

  function settle(): void {
    timer = undefined;
    const isEverybody = changed.has(EVERYBODY);
    // A new phone and the person's computers get what a word about any of their phones gives them.
    const people = new Set<string>();
    for (const each of changed) if (each !== EVERYBODY) people.add(ports.personOf(each));
    const identities = [...given.keys()].filter((each) => {
      const theirs = [ports.personOf(each), ...(ports.formerlyOf?.(each) ?? [])];
      return isEverybody || changed.has(each) || theirs.some((person) => people.has(person));
    });
    changed.clear();
    reopenThose(identities, { mustReopen: hasNewAnswer });
  }

  return {
    mayServe(ask) {
      const { identity, discoveryKey } = ask;
      const isServed = decide(ask, lookNow());
      if (identity !== undefined) {
        given.set(identity, (given.get(identity) ?? new Map()).set(discoveryKey, isServed));
      }
      return isServed;
    },
    mayHaveChanged(identity) {
      const now = Date.now();
      if (timer === undefined) firstChangeAt = now;
      clearTimeout(timer);
      changed.add(identity ?? EVERYBODY);
      const left = Math.max(0, firstChangeAt + SERVING_SETTLE_MAX_MS - now);
      timer = setTimeout(settle, Math.min(SERVING_SETTLE_MS, left));
    },
    cutOffRemoved() {
      reopenThose(given.keys(), { mustReopen: hasRemovedDrive });
    },
    lookAgain() {
      clearTimeout(timer);
      changed.add(EVERYBODY);
      settle();
    },
    forget(identity) {
      given.delete(identity);
    },
    close() {
      clearTimeout(timer);
      given.clear();
    },
  };
}
