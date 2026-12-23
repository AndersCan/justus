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
  /** Every drive of the album, also earlier ones and this phone's own. */
  drives: ReadonlySet<string>;
  /** The drives among them that this phone made for this album. No other album can have them. */
  ownDrives: ReadonlySet<string>;
  /** Drives on the album's lists whose holder's identity is not known yet. */
  unknownHolders: ReadonlySet<string>;
  serving: AlbumServing;
};

export type ServingPorts = {
  /** This phone's identity drive, which everybody gets, also without a proof: it holds nothing of an album. */
  ownDriveKey(): string;
  /** This phone's drives for its waiting asks. They can be asked for before they are open, by whoever is Admin then. */
  askDriveKeys(): Iterable<string>;
  albums(): ServingAlbum[];
  discoveryKeyOf(driveKey: string): string;
  driveOfCore(discoveryKey: string): string | undefined;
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

const EVERYBODY = Symbol("everybody");

export function createServing(ports: ServingPorts): Serving {
  const given = new Map<string, Map<string, boolean>>();
  const discoveryKeys = new Map<string, string>();
  /** A drive that left an album's lists stays under that album's rule until the app restarts. */
  const albumsOfDrive = new Map<string, Set<string>>();
  const loggedUnplaced = new Set<string>();
  const changed = new Set<string | typeof EVERYBODY>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let firstChangeAt = 0;

  function discoveryKeyOf(driveKey: string): string {
    const known = discoveryKeys.get(driveKey);
    if (known !== undefined) return known;
    const made = ports.discoveryKeyOf(driveKey);
    discoveryKeys.set(driveKey, made);
    return made;
  }

  function rememberDrives(albums: ServingAlbum[]): void {
    for (const { id, drives } of albums) {
      for (const drive of drives) {
        albumsOfDrive.set(drive, (albumsOfDrive.get(drive) ?? new Set()).add(id));
      }
    }
  }

  /**
   * What the drives themselves prove comes first: an album's list is written by its Admin, who can name
   * the core of somebody else's photos there as if it were a drive.
   */
  function driveOf(discoveryKey: string): string | undefined {
    const placed = ports.driveOfCore(discoveryKey);
    if (placed !== undefined) return placed;
    const named = [ports.ownDriveKey(), ...albumsOfDrive.keys(), ...ports.askDriveKeys()];
    return named.find((drive) => discoveryKeyOf(drive) === discoveryKey);
  }

  function holdingOf(drive: string, options: { albums: ServingAlbum[] }): ServingAlbum[] {
    const { albums } = options;
    const own = albums.filter(({ ownDrives }) => ownDrives.has(drive));
    if (own.length > 0) return own;
    const ids = albumsOfDrive.get(drive);
    return albums.filter(({ id }) => ids?.has(id));
  }

  /**
   * Every person has a drive of their own in each album, so a drive that albums of two Admins name is in one
   * of them by a false list. Nobody can tell which, so both must say yes. One Admin's albums agree.
   */
  function isServedByAll(identity: string | undefined, holding: readonly ServingAlbum[]): boolean {
    const byAdmin = new Map<string, boolean>();
    for (const { id, serving } of holding) {
      const admin = serving.admin ?? id;
      const isServed = decideServing(identity, serving).isServed;
      byAdmin.set(admin, isServed || byAdmin.get(admin) === true);
    }
    return [...byAdmin.values()].every(Boolean);
  }

  function isAskDrive(drive: string): boolean {
    return [...ports.askDriveKeys()].includes(drive);
  }

  function logUnplaced(discoveryKey: string): void {
    if (loggedUnplaced.has(discoveryKey)) return;
    loggedUnplaced.add(discoveryKey);
    ports.log("serving.unplaced", { core: discoveryKey.slice(0, 8) });
  }

  function decide(ask: ServingAsk): boolean {
    const { identity, discoveryKey } = ask;
    const albums = ports.albums();
    rememberDrives(albums);
    const drive = driveOf(discoveryKey);
    if (drive === undefined) {
      logUnplaced(discoveryKey);
      return false;
    }
    // Somebody's own identity drive holds their asks, so it goes to and from them also after a Remove.
    if (drive === ports.ownDriveKey() || drive === identity) return true;
    const holding = holdingOf(drive, { albums });
    if (holding.length === 0) return identity !== undefined && isAskDrive(drive);
    return isServedByAll(identity, holding);
  }

  function hasNewAnswer(identity: string): boolean {
    const answers = given.get(identity) ?? [];
    return [...answers].some(([core, isServed]) => {
      return decide({ identity, discoveryKey: core }) !== isServed;
    });
  }

  /** Whether they were given a drive that a Remove now takes from them. */
  function hasRemovedDrive(identity: string, options: { albums: ServingAlbum[] }): boolean {
    const removing = options.albums.filter(({ serving }) => {
      return isOut(decideServing(identity, serving).reason);
    });
    if (removing.length === 0) return false;
    const answers = given.get(identity) ?? [];
    return [...answers].some(([core, isServed]) => {
      const drive = isServed ? driveOf(core) : undefined;
      if (drive === undefined || decide({ identity, discoveryKey: core })) return false;
      return holdingOf(drive, { albums: removing }).length > 0;
    });
  }

  function reopen(identity: string): void {
    given.delete(identity);
    ports.log("serving.changed", { identity: identity.slice(0, 8) });
    ports.servingChanged(identity);
  }

  function settle(): void {
    timer = undefined;
    const identities = changed.has(EVERYBODY) ? [...given.keys()] : [...changed];
    changed.clear();
    for (const identity of identities) {
      if (typeof identity === "string" && hasNewAnswer(identity)) reopen(identity);
    }
  }

  return {
    mayServe(ask) {
      const { identity, discoveryKey } = ask;
      const isServed = decide(ask);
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
      const albums = ports.albums();
      for (const identity of given.keys()) {
        if (hasRemovedDrive(identity, { albums })) reopen(identity);
      }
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
