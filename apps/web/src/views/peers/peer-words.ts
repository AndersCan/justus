import type { Peer } from "@justus/core";
import { copy } from "../../copy/copy";
import type { PeerSpeed } from "../../machines/peers/peer-speeds";
import { speedMegabytes } from "../../utils/speed-words";
import type { Reach, Trouble } from "./where-it-broke";

interface PeerNameOptions {
  /** The people this phone saved as friends: identity to name. */
  friends: Readonly<Record<string, string>>;
}

/** The name this phone saved for them, else what they call themselves, else a word for somebody unknown. */
export function peerName(peer: Pick<Peer, "id" | "name">, options: PeerNameOptions): string {
  return options.friends[peer.id] || peer.name || copy("peers.somebody");
}

interface StatusOptions {
  speed: PeerSpeed | undefined;
}

/**
 * The one line that says how it stands with a peer, in the list and on their sheet. While photos move it is the faster
 * direction's speed.
 */
export function statusWords(reach: Reach, options: StatusOptions): string {
  if (reach.done === 4) return connectedWords(options.speed);
  if (reach.isTrying) return tryingWords(reach);
  return STATUS_OF_TROUBLE[reach.trouble ?? "unclear"]();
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
  return reach.trouble && TROUBLE_COPY[reach.trouble](options.name);
}

interface TroubleOptions {
  /** The peer's name, for texts that name them. */
  name: string;
}

function openJustus(name: string): string {
  return copy("peers.open_justus_help", { name });
}

function byItself(): string {
  return copy("peers.by_itself_help");
}

const TROUBLE_COPY: Record<Trouble, (name: string) => TroubleWords> = {
  offline: () => ({ what: copy("peers.offline_what"), help: copy("peers.offline_help") }),
  notFound: (name) => ({
    what: copy("peers.not_found_what", { name }),
    help: openJustus(name),
  }),
  noAnswer: (name) => ({
    what: copy("peers.no_answer_what", { name }),
    help: openJustus(name),
  }),
  blocked: () => ({ what: copy("peers.blocked_what"), help: copy("peers.blocked_help") }),
  mustWait: () => ({ what: copy("peers.must_wait_what"), help: byItself() }),
  unclear: () => ({ what: copy("peers.unclear_what"), help: byItself() }),
};
