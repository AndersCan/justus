/**
 * A new phone that took the lost one's place gets a drive of its own in each album of somebody else: it tells
 * the Admin's phone which drive, and that phone puts it on the album's lists by itself. photo-store knows the
 * albums. Decision in docs/adr/0011-a-lost-phone.md, rule 9.
 */
import { type Connected, createNewsTeller } from "../devices/news-teller";
import type { FriendMessage } from "../membership/records";
import type { P2pLog } from "../p2p-log";

/** How often the Admin's phone looks again at a place it could not give yet. */
export const GIVE_AGAIN_MS = 30_000;
/** Of one phone, while it is connected. It says the others again next time. */
const MAX_WAITING_PER_PHONE = 1_000;

export type AlbumPlaceMessage = Extract<FriendMessage, { kind: "newPhoneDrive" }>;

/** A place a new phone asks for. `album` is the discovery key of the share key. */
export interface AskedPlace {
  album: string;
  /** The phone's own drive in the album. */
  drive: string;
}

export interface WantedPlace extends AskedPlace {
  /** The phone that speaks for the Admin now. */
  admin: string;
}

export interface PlaceOfPhone extends AskedPlace {
  /** The new phone, proven. */
  phone: string;
}

export interface AlbumPlacePorts {
  ownIdentity(): string;
  connections(): Connected[];
  provenIdentity(conn: number): Promise<string | undefined>;
  send(conn: number, message: AlbumPlaceMessage): boolean;
  /** New phone: the albums whose lists do not have its drive yet. */
  wanted(): WantedPlace[];
  /** Admin: puts the drive on the album's lists. False while it cannot, or may not. */
  give(place: PlaceOfPhone): Promise<boolean>;
  log: P2pLog;
}

interface HearOptions {
  /** Who proved to have sent it. */
  sender: string;
}

export interface AlbumPlaces {
  start(): void;
  hear(message: AlbumPlaceMessage, options: HearOptions): void;
  /** Somebody connected, or an album changed. Never throws. */
  mayTellMore(): void;
  /** Whom this device follows changed: a place that waited may be given now. Never throws. */
  mayGive(): void;
  close(): void;
}

export function createAlbumPlaces(ports: AlbumPlacePorts): AlbumPlaces {
  /** Admin: what connected phones asked for and did not get yet, by phone and then by album. */
  const waiting = new Map<string, Map<string, PlaceOfPhone>>();
  let isStarted = false;
  let isGiving = false;
  let isAskedAgain = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const teller = createNewsTeller<AlbumPlaceMessage>({
    ownIdentity: () => ports.ownIdentity(),
    connections: () => ports.connections(),
    provenIdentity: (conn) => ports.provenIdentity(conn),
    send: (conn, message) => ports.send(conn, message),
    newsFor({ identity }) {
      const theirs = ports.wanted().filter(({ admin }) => admin === identity);
      return theirs.map(({ album, drive }) => {
        return { about: album, version: drive, message: { kind: "newPhoneDrive", album, drive } };
      });
    },
    log: ports.log,
  });

  function forgetThoseGone(): void {
    const connected = new Set(ports.connections().map(({ identity }) => identity));
    for (const phone of waiting.keys()) if (!connected.has(phone)) waiting.delete(phone);
  }

  async function giveTo(place: PlaceOfPhone): Promise<void> {
    const { phone, album } = place;
    const isGiven = await ports.give(place).catch((error: unknown) => {
      ports.log("error", { where: "newPhone.place", err: String(error) });
      return false;
    });
    const theirs = waiting.get(phone);
    // It can have named another drive meanwhile.
    if (isGiven && theirs?.get(album) === place) theirs.delete(album);
    if (theirs?.size === 0) waiting.delete(phone);
  }

  async function giveAll(): Promise<void> {
    forgetThoseGone();
    for (const place of [...waiting.values()].flatMap((theirs) => [...theirs.values()])) {
      if (isStarted) await giveTo(place);
    }
  }

  function mayGive(): void {
    if (!isStarted || waiting.size === 0) return;
    if (isGiving) {
      isAskedAgain = true;
      return;
    }
    isGiving = true;
    clearTimeout(timer);
    void giveAll().finally(() => {
      isGiving = false;
      const isAgain = isAskedAgain;
      isAskedAgain = false;
      if (isAgain) mayGive();
      else if (isStarted && waiting.size > 0) timer = setTimeout(mayGive, GIVE_AGAIN_MS);
    });
  }

  return {
    start() {
      isStarted = true;
      teller.mayTellMore();
      mayGive();
    },
    hear(message, options) {
      const { album, drive } = message;
      const { sender: phone } = options;
      const theirs = waiting.get(phone) ?? new Map<string, PlaceOfPhone>();
      if (!theirs.has(album) && theirs.size >= MAX_WAITING_PER_PHONE) return;
      waiting.set(phone, theirs.set(album, { phone, album, drive }));
      mayGive();
    },
    mayTellMore() {
      if (isStarted) teller.mayTellMore();
    },
    mayGive,
    close() {
      isStarted = false;
      clearTimeout(timer);
      teller.close();
      waiting.clear();
    },
  };
}
