import type { ComputerProgress, OwnComputer, Peer } from "@justus/core";
import { copy } from "../../copy/copy";
import { type PhotosOptions, savesOf } from "../../machines/computer-saving/saving-count";
import type { PeerSpeed } from "../../machines/peers/peer-speeds";
import { COMPUTERS_ID } from "../../machines/peers/own-computers";
import { progressWords } from "../own-computers/progress-words";
import { speedMegabytes } from "../../utils/speed-words";
import type { Reach, Trouble } from "./where-it-broke";

interface PeerNameOptions {
  /** The people this phone saved as friends: identity to name. */
  friends: Readonly<Record<string, string>>;
}

type NamedPeer = Pick<Peer, "id" | "name" | "isOwnComputer">;

/**
 * The name a peer is shown by, or "" when nothing names them: the name this phone saved for a person, else what they
 * call themselves. An own computer goes by its own name only, also when it was saved as a friend; it always has one.
 */
export function knownNameOf(peer: NamedPeer, options: PeerNameOptions): string {
  if (peer.isOwnComputer === true) return peer.name;
  return options.friends[peer.id] || peer.name;
}

/** See {@link knownNameOf}, else a word for somebody unknown. The group of computers is called as its title. */
export function peerName(peer: NamedPeer, options: PeerNameOptions): string {
  if (peer.id === COMPUTERS_ID) return copy("home_computers.title");
  return knownNameOf(peer, options) || copy("peers.somebody");
}

interface StatusOptions {
  speed: PeerSpeed | undefined;
  /** What is left to save on this computer of the person's, as it says; undefined for anybody else. */
  saves?: ComputerProgress | undefined;
}

/**
 * The one line that says how it stands with a peer, in the list and on their sheet. While photos move it is the faster
 * direction's speed. Connected own computer: what is left to save there, once that is known.
 */
export function statusWords(reach: Reach, options: StatusOptions): string {
  if (reach.done === 4) {
    if (options.saves === undefined) return connectedWords(options.speed);
    return progressWords(options.saves, { isOnline: true });
  }
  if (reach.isTrying) return tryingWords(reach);
  return STATUS_OF_TROUBLE[reach.trouble ?? "unclear"]();
}

/**
 * What is left to save on each of the person's computers, by identity, for those that say. Nothing is left out while the
 * computers are not read. "Has everything" only once it is known, as {@link savesOf} says.
 */
export function savesOfComputers(
  computers: readonly OwnComputer[] | undefined,
  options: PhotosOptions,
): ReadonlyMap<string, ComputerProgress> {
  const saves = new Map<string, ComputerProgress>();
  for (const computer of computers ?? []) {
    const left = savesOf(computer, options);
    if (left !== undefined) saves.set(computer.identity, left);
  }
  return saves;
}

/** The status with each trouble. */
const STATUS_OF_TROUBLE: Record<Trouble, () => string> = {
  offline: () => copy("peers.offline"),
  notFound: () => copy("peers.not_found"),
  noAnswer: () => copy("peers.no_answer"),
  blocked: () => copy("peers.blocked"),
  mustWait: () => copy("peers.must_wait"),
  unclear: () => copy("peers.unclear"),
};

/** Looking when nothing has been reached yet and no try failed; else connecting. */
function tryingWords(reach: Reach): string {
  const isLooking = reach.done < 2 && reach.trouble === undefined;
  return isLooking ? copy("peers.looking") : copy("peers.connecting");
}

/** The faster direction with its speed; plain "Connected" when no speed reads. */
function connectedWords(speed: PeerSpeed | undefined): string {
  if (speed === undefined) return copy("peers.connected");
  const isGetting = speed.received >= speed.sent;
  const megabytes = speedMegabytes(isGetting ? speed.received : speed.sent);
  if (megabytes === undefined) return copy("peers.connected");
  return isGetting
    ? copy("peers.getting", { speed: megabytes })
    : copy("peers.sending", { speed: megabytes });
}

/** What happened, and the one thing that helps. */
export interface TroubleWords {
  what: string;
  help: string;
}

/** What a person reads about a trouble; undefined without one. */
export function troubleWords(reach: Reach, options: TroubleOptions): TroubleWords | undefined {
  return reach.trouble && TROUBLE_COPY[reach.trouble](options);
}

interface TroubleOptions {
  /** The peer's name, for texts that name them. */
  name: string;
  /** A computer of this person: its help says Justus must be open on it. */
  isOwnComputer: boolean;
  /** This phone is known to be on mobile data: a blocked peer is then helped by WiFi only. */
  isOnMobileData: boolean;
}

/** Justus must be open on the computer, or on the friend's phone, for them to be reached. */
function openJustus(options: TroubleOptions): string {
  if (options.isOwnComputer) return copy("peers.open_justus_computer_help", { name: options.name });
  return copy("peers.open_justus_help", { name: options.name });
}

function byItself(): string {
  return copy("peers.by_itself_help");
}

const TROUBLE_COPY: Record<Trouble, (options: TroubleOptions) => TroubleWords> = {
  offline: () => ({ what: copy("peers.offline_what"), help: copy("peers.offline_help") }),
  notFound: (options) => ({
    what: copy("peers.not_found_what", { name: options.name }),
    help: openJustus(options),
  }),
  noAnswer: (options) => ({
    what: copy("peers.no_answer_what", { name: options.name }),
    help: openJustus(options),
  }),
  blocked: (options) => ({
    what: copy("peers.blocked_what", { name: options.name }),
    // On mobile data already, so the one other way is WiFi.
    help: options.isOnMobileData ? copy("peers.blocked_help_wifi") : copy("peers.blocked_help"),
  }),
  mustWait: (options) => ({
    what: copy("peers.must_wait_what", { name: options.name }),
    help: byItself(),
  }),
  unclear: () => ({ what: copy("peers.unclear_what"), help: byItself() }),
};
