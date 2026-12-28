import type { Clock } from "@mantaq/core";
import type { OriginalFacts, OriginalState, ShownFormat } from "@justus/core";
import type { StreamedMedia } from "../lazy-media.ts";
import { errText } from "../p2p-log.ts";
import type { Drive } from "../ports/drive-store.ts";
import type { Files } from "../ports/files.ts";
import type { HostConvert } from "./convert-port.ts";
import { createDeletedLook, findOriginal, type FormatAlbum } from "./format-album.ts";
import { createFormatAsker, type MadeFile, type MakerPhone } from "./format-asker.ts";
import {
  type Connection,
  createFormatConnections,
  type FormatConnectionsDeps,
} from "./format-connections.ts";
import { createFormatMaker } from "./format-maker.ts";
import { createFormatNoes } from "./format-noes.ts";
import { type FormatAsk, type FormatMessage } from "./format-messages.ts";
import type { JoinOptions } from "./format-photo-ask.ts";
import { createFormatRefusals } from "./format-refusals.ts";
import { createTakeMade } from "./format-take.ts";
import { createGrowingPauses } from "./growing-pauses.ts";
import {
  createMadeFiles,
  type DropDeletedOptions,
  type MadeDrive,
  photoKeyOf,
} from "./made-files.ts";
import type { OriginalRef } from "./open-original.ts";
import { createShownFormats, type WaitOptions } from "./shown-formats.ts";

/** What this needs of the photo store. */
export interface FormatsPort extends FormatConnectionsDeps {
  fs: Files;
  clock: Clock;
  /** Outlives the app's cache. */
  storageDir: string;
  cacheDir: string;
  /** Another version tries again what this one could not convert. */
  appVersion: string;
  convert: HostConvert;
  /** Hex. */
  hash(text: string): string;
  newId(): string;
  /** The Originals albums this phone is in. */
  albums(): FormatAlbum[];
  /** Whether an album is still on this phone, opened or not. */
  isSaved(folderId: string): boolean;
  /** Whether Download all is on for an album. */
  isDownloadAll(folderId: string): boolean;
  /** Whether this many bytes fit and leave the phone the free space it needs. */
  hasRoom(bytes: number): boolean;
  /** The most bytes of JPEGs made for other phones; `CACHE_BYTES` when left out. */
  cacheLimitBytes?: number;
  /** This phone's own drive in an album, also after it was removed from it. */
  ownDriveOf(folderId: string): Drive | undefined;
  /** An open drive of an album. */
  driveIn(at: MadeDrive): Drive | undefined;
  /** False when it did not go out. */
  send(conn: number, message: FormatMessage): boolean;
  /** Where a photo stands now; without `state` it can be loaded. */
  onState(photo: OriginalRef, state?: OriginalState): void;
}

export interface OpenShownOptions extends WaitOptions {
  openOriginal(): Promise<StreamedMedia>;
}

/** Why a pass of `keepJpegs` left photos out: the phone is short of space, or `isWanted` said no. */
export type KeepJpegsStop = "noSpace" | "notWanted";

export interface KeepJpegsOptions extends WaitOptions {
  photos: readonly OriginalRef[];
  /** The pass ended; without `why` it came to the end of the photos. */
  onEnd?(why?: KeepJpegsStop): void;
}

type PassOptions = Pick<OriginalRef, "folderId">;

/** Shows originals in a format this phone can draw, and makes JPEGs for phones that cannot. */
export interface Formats {
  /** The page told what it can draw. */
  setShown(formats: readonly ShownFormat[]): void;
  /** Whether the page needs a JPEG of this original. Undefined while the page has not told: then fetch nothing ahead. */
  needsJpeg(facts: OriginalFacts): boolean | undefined;
  /** The original when the page can draw it, else a JPEG of it: then the original is not fetched. Rejects when nobody waits any more. */
  open(photo: OriginalRef, options: OpenShownOptions): Promise<StreamedMedia>;
  /** Why the page has no JPEG of the photo yet, while somebody waits for it. */
  stateOf(photo: OriginalRef): OriginalState | undefined;
  /**
   * For Download all: fetches the JPEG of each photo in turn, leaving out one that nobody can open now. When a phone
   * said later, the pass runs again after a while. Ends when the phone has too little free space. One pass at a time for an album; the newest call that came meanwhile runs
   * after it.
   */
  keepJpegs(folderId: string, options: KeepJpegsOptions): Promise<void>;
  /** A format message from a connection whose identity is proven. */
  received(from: Connection, message: FormatMessage): void;
  /** Phones came or went, or say they hold other photos. */
  phonesChanged(): void;
  /** Deletes the JPEGs of photos that left the album. Never rejects. */
  dropDeleted(folderId: string): Promise<void>;
  /** Deletes the JPEGs made for other phones, and those the page shows in albums with Download all off. Returns the bytes freed. */
  emptyCache(): Promise<number>;
  /** What `emptyCache` frees. */
  cacheBytes(): number;
  /** Of an album's JPEGs that `emptyCache` leaves. */
  bytesKept(folderId: string): number;
  close(): void;
}

const CRASH_NOTE = /^convert-crash-.*\.json$/;
const MADE_DIR = "/made";
const LOCAL_READ_MS = 5_000;
const READS_END_MS = 2_000;
/** After a start the album's lists take a moment. An ask waits, as a `no` holds for ten minutes. */
const LISTS_WAIT_MS = 60_000;
const LOOK_AGAIN_MS = 500;
const GIVEN_UP_MS = 3_000;

export function createFormats(port: FormatsPort): Formats {
  const { fs, clock, storageDir, appVersion } = port;
  const now = () => clock.now();
  const shown = createShownFormats(clock);
  const phones = createFormatConnections(port);
  /** By `photoKeyOf`: how many wait for the JPEG, and what the page was told. */
  const wanted = new Map<string, number>();
  const states = new Map<string, OriginalState>();
  /** By `photoKeyOf`: wanted, but no phone that is here can make it. The timer tells the page. */
  const givenUp = new Map<string, number>();
  /** By `photoKeyOf`: given up for now, as a phone said later. */
  const askedLater = new Set<string>();
  /** By album: the newest call of `keepJpegs`, while a pass runs. */
  const keeping = new Map<string, KeepJpegsOptions>();
  /** By album, for what `keepJpegs` left out because a phone said later. */
  const lastPasses = new Map<string, KeepJpegsOptions>();
  const passPauses = createGrowingPauses({
    clock,
    onOver(folderId) {
      const pass = lastPasses.get(folderId);
      if (pass !== undefined) void keepJpegs(folderId, pass);
    },
  });
  let isClosed = false;

  const madeFiles = createMadeFiles({
    fs,
    dir: storageDir,
    name: "converted.json",
    now,
    isDownloadAll: port.isDownloadAll,
    limitBytes: port.cacheLimitBytes,
    driveOf(at) {
      const drive = port.driveIn(at);
      // Only for the moment: forgetting the file now would leave its bytes behind.
      const isNotOpen = drive === undefined && port.isSaved(at.folderId);
      return isNotOpen
        ? Promise.reject(new Error("the album is not open"))
        : Promise.resolve(drive);
    },
  });
  const keptFiles = {
    ...madeFiles,
    async keep(photo: OriginalRef, options: Parameters<typeof madeFiles.keep>[1]) {
      await madeFiles.keep(photo, options);
      const album = albumOf(photo);
      if (album === undefined) return;
      // It can have been deleted while it was converted or fetched.
      const isDeleted = await createDeletedLook(album)({ driveKey: photo.drive.key, id: photo.id });
      if (isDeleted) await dropDeleted(photo.folderId);
    },
  };

  function albumOf(photo: Pick<OriginalRef, "folderId">): FormatAlbum | undefined {
    return port.albums().find(({ folderId }) => folderId === photo.folderId);
  }

  async function standingOf(identity: string, album: FormatAlbum): Promise<"in" | "out"> {
    const giveUpAt = now() + LISTS_WAIT_MS;
    let standing = album.standingOf(identity);
    while (standing === "unsaid" && now() < giveUpAt && !isClosed) {
      await new Promise<void>((resolve) => {
        clock.setTimeout(LOOK_AGAIN_MS, { cb: resolve });
      });
      standing = album.standingOf(identity);
    }
    return standing === "in" ? "in" : "out";
  }

  function albumNamedIn(ask: FormatAsk): FormatAlbum | undefined {
    return port.albums().find(({ discoveryKey }) => discoveryKey === ask.album);
  }

  async function mayAsk(sender: string, ask: FormatAsk): Promise<boolean> {
    const album = albumNamedIn(ask);
    return album !== undefined && album.mayAdd && (await standingOf(sender, album)) === "in";
  }

  /** What is only missing for now rejects, which answers `later`. */
  async function photoFor(ask: FormatAsk): Promise<OriginalRef | undefined> {
    const album = albumNamedIn(ask);
    const drive = album?.drives.find(({ discoveryKey }) => discoveryKey === ask.drive);
    if (album === undefined || drive === undefined) throw new Error("the album is not open");
    const photo = await findOriginal(album, { drive, driveKey: drive.key, id: ask.photo });
    if (photo === undefined) return undefined;
    if (!(await drive.has(photo.path))) throw new Error("the photo is not whole here");
    return photo;
  }

  const maker = createFormatMaker({
    fs,
    workFolder: `${port.cacheDir}/converting`,
    crashNote: openCrashNote(port),
    convert: port.convert,
    mayAsk,
    photoFor,
    hasRoom: port.hasRoom,
    ownDriveOf: ({ folderId }) => Promise.resolve(port.ownDriveOf(folderId)),
    madeFiles: keptFiles,
    send(sender, answer) {
      for (const conn of phones.of(sender)) port.send(conn, answer);
    },
    now,
  });

  function makersOf(photo: OriginalRef): MakerPhone[] {
    const album = albumOf(photo);
    const adders = album?.adders() ?? [];
    const holders = adders.filter(
      ({ identity, holds }) => album?.standingOf(identity) === "in" && holds(photo.id),
    );
    return holders.flatMap(({ identity, drive }) => {
      const isAdder = drive.key === photo.drive.key;
      return phones.of(identity).map((conn) => ({ conn, identity, mayAdd: true, isAdder }));
    });
  }

  function setState(photo: OriginalRef, state?: OriginalState): void {
    const key = photoKeyOf(photo);
    if (states.get(key) === state) return;
    if (state === undefined) states.delete(key);
    else states.set(key, state);
    port.onState(photo, state);
  }

  /** The page hears it only once it has lasted: a phone that just came has not said yet which photos it has. */
  function giveUp(photo: OriginalRef): void {
    const key = photoKeyOf(photo);
    if (givenUp.has(key)) return;
    const timer = clock.setTimeout(GIVEN_UP_MS, {
      cb: () => setState(photo, "nobodyCanOpen"),
    });
    givenUp.set(key, timer);
  }

  function stopGivingUp(key: string): void {
    const timer = givenUp.get(key);
    if (timer !== undefined) clock.clearTimeout(timer);
    givenUp.delete(key);
  }

  const asker = createFormatAsker({
    clock,
    convertHere: (photo) => maker.makeHere(photo),
    makers: makersOf,
    onPhonesChanged: (listener) => phones.onChange(listener),
    send: (conn, ask) => port.send(conn, ask),
    discoveryKeysOf(photo) {
      const album = albumOf(photo);
      if (album === undefined) throw new Error("the album is not open");
      return { album: album.discoveryKey, drive: photo.drive.discoveryKey };
    },
    newAskId: () => port.newId(),
    hash: (text) => port.hash(text),
    takeMade: createTakeMade({
      clock,
      driveOf(photo, { identity }) {
        const adders = albumOf(photo)?.adders() ?? [];
        return Promise.resolve(adders.find((adder) => adder.identity === identity)?.drive);
      },
    }),
    madeFiles: keptFiles,
    noes: createFormatNoes({ now }),
    silent: createFormatNoes({ now }),
    refusals: createFormatRefusals({
      fs,
      dir: storageDir,
      name: "convert-refusals.json",
      version: appVersion,
    }),
    onState: (photo, state) => {
      const key = photoKeyOf(photo);
      if (state === "later") askedLater.add(key);
      else askedLater.delete(key);
      if (state !== "waiting") return giveUp(photo);
      stopGivingUp(key);
      setState(photo, "waitingForFormat");
    },
  });

  async function want(photo: OriginalRef, options: JoinOptions): Promise<MadeFile | undefined> {
    const key = photoKeyOf(photo);
    wanted.set(key, (wanted.get(key) ?? 0) + 1);
    let file: MadeFile | undefined;
    try {
      file = await asker.want(photo, {
        format: "jpeg-1",
        isWanted: () => !isClosed && options.isWanted(),
        mayTake: options.mayTake,
      });
      return file;
    } finally {
      const left = (wanted.get(key) ?? 1) - 1;
      if (left > 0) wanted.set(key, left);
      else wanted.delete(key);
      const isOver = file !== undefined || left === 0;
      if (isOver) {
        stopGivingUp(key);
        setState(photo);
      }
    }
  }

  /** A kind that nobody opens is not asked for as a JPEG either. */
  function needsJpeg({ format }: OriginalFacts): boolean | undefined {
    const canShow = format === "other" || shown.canShow(format);
    return canShow === undefined ? undefined : !canShow;
  }

  /** Never rejects. */
  async function keepPass(
    pass: KeepJpegsOptions,
    { folderId }: PassOptions,
  ): Promise<KeepJpegsStop | undefined> {
    let isLeftForLater = false;
    for (const photo of pass.photos) {
      if (await madeFiles.isKept(photo)) continue;
      if (isClosed || !pass.isWanted()) return "notWanted";
      if (makersOf(photo).length === 0) continue;
      if (!port.hasRoom(photo.facts.bytes)) return "noSpace";
      const key = photoKeyOf(photo);
      const room = { isShort: false };
      const isWanted = () => pass.isWanted() && !givenUp.has(key) && !room.isShort;
      function mayTake(bytes: number): boolean {
        room.isShort = !port.hasRoom(bytes);
        return !room.isShort;
      }
      await want(photo, { isWanted, mayTake }).catch((error: unknown) => {
        console.error(`[justus] a JPEG was not fetched ahead: ${errText(error)}`);
      });
      if (room.isShort) return "noSpace";
      isLeftForLater ||= askedLater.has(key);
      if (!pass.isWanted()) return "notWanted";
    }
    if (isLeftForLater) passPauses.start(folderId);
    else passPauses.forget(folderId);
    return undefined;
  }

  async function keepJpegs(folderId: string, options: KeepJpegsOptions): Promise<void> {
    const isRunning = keeping.has(folderId);
    keeping.set(folderId, options);
    if (isRunning) return;
    let pass: KeepJpegsOptions | undefined = options;
    while (pass !== undefined) {
      lastPasses.set(folderId, pass);
      const why = await keepPass(pass, { folderId });
      pass.onEnd?.(why);
      const next = keeping.get(folderId);
      pass = next === pass ? undefined : next;
    }
    keeping.delete(folderId);
  }

  /** The entries go as well: the photo is never converted again, so no path gets other bytes. */
  async function dropOwnEntries(
    album: FormatAlbum,
    { isDeleted }: DropDeletedOptions,
  ): Promise<void> {
    const { ownDrive } = album;
    for await (const { path, metadata } of ownDrive.list(MADE_DIR, { wait: false })) {
      const id = path.split("/")[2] ?? "";
      const drive = album.drives.find(({ discoveryKey }) => discoveryKey === metadata.of);
      if (drive === undefined || !(await isDeleted({ driveKey: drive.key, id }))) continue;
      const cleared = await ownDrive.clearWhenIdle(path, { timeoutMs: READS_END_MS });
      if (cleared === "cleared") await ownDrive.del(path);
    }
  }

  async function dropDeleted(folderId: string): Promise<void> {
    const album = albumOf({ folderId });
    if (album === undefined) return;
    const look = { isDeleted: createDeletedLook(album) };
    try {
      await madeFiles.dropDeleted(folderId, look);
      await dropOwnEntries(album, look);
    } catch (error: unknown) {
      console.error(`[justus] JPEGs of deleted photos not deleted: ${errText(error)}`);
    }
  }

  return {
    setShown: (formats) => shown.set(formats),
    needsJpeg,
    async open(photo, options) {
      const { format } = photo.facts;
      const isShown = format === "other" || (await shown.waitToShow(format, options));
      if (isShown) return options.openOriginal();
      const file = await want(photo, options);
      if (file === undefined) throw new Error("nobody waits for the photo");
      return toMedia(file);
    },
    stateOf: (photo) => states.get(photoKeyOf(photo)),
    keepJpegs,
    received(from, message) {
      phones.proved(from);
      if (message.kind === "formatAsk") maker.received(from.identity, message);
      else asker.received(from.identity, message);
    },
    phonesChanged: () => phones.changed(),
    dropDeleted,
    emptyCache: () => maker.emptyCache(),
    cacheBytes() {
      madeFiles.forgetAlbums((folderId) => !port.isSaved(folderId));
      return maker.cacheBytes();
    },
    bytesKept: madeFiles.bytesKept,
    close() {
      isClosed = true;
      passPauses.close();
      for (const key of givenUp.keys()) stopGivingUp(key);
    },
  };
}

/** One note for each app version, so that an update tries again. */
function openCrashNote(port: Pick<FormatsPort, "fs" | "storageDir" | "appVersion">): string {
  const { fs, storageDir, appVersion } = port;
  const name = `convert-crash-${appVersion}.json`;
  const files = fs.existsSync(storageDir) ? fs.readdirSync(storageDir).map(String) : [];
  for (const file of files) {
    if (CRASH_NOTE.test(file) && file !== name) fs.rmSync(`${storageDir}/${file}`, { force: true });
  }
  return `${storageDir}/${name}`;
}

function toMedia(file: MadeFile): StreamedMedia {
  const { drive, path, bytes } = file;
  return {
    size: bytes,
    mime: "image/jpeg",
    async stream() {
      const read = await drive.readRange(path, {
        start: 0,
        end: bytes - 1,
        timeoutMs: LOCAL_READ_MS,
      });
      if (read.kind !== "open") throw new Error(`the JPEG is ${read.kind}`);
      if (read.size === bytes) return read.stream;
      read.stream.destroy();
      throw new Error("the JPEG changed");
    },
  };
}
