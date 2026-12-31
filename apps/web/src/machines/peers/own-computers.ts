import type { Peer, PeerLink, PeerTraffic } from "@justus/core";
import type { PeerSpeed } from "./peer-speeds";

/** The id of the group of own computers, where a peer has their identity. */
export const COMPUTERS_ID = "own-computers";

/** What has one face and one row on the Peers page: a peer, or all of this person's computers together. */
export interface ShownPeer extends Peer {
  /** Set on the group only: the computers in it, two or more, in the report's order. */
  computers?: readonly Peer[];
}

/**
 * The peers with this person's computers as one, so that ten of them take one place:
 * - fewer than two own computers -> the same peers, each as they are
 * - two or more -> one group in the place of the first of them; everybody else keeps their order
 * - the group -> `id` COMPUTERS_ID, `name` "", `albums` [], `isOwnComputer` true, `computers` all of them
 * - its `link` -> that of the computer that got furthest: connected, then trying without `trouble`, then trying with one,
 *   then stuck with blocked, mustWait or unclear, then looking, then stuck with noAnswer, then with notFound; the first of equals
 * - its `traffic` -> the sum over its connected computers; unset when none is connected
 */
export function groupComputers(peers: readonly Peer[]): ShownPeer[] {
  const own = peers.filter((peer) => peer.isOwnComputer === true);
  if (own.length < 2) return [...peers];
  const group = groupOf(own);
  const shown: ShownPeer[] = [];
  let isPlaced = false;
  for (const peer of peers) {
    if (peer.isOwnComputer !== true) {
      shown.push(peer);
    } else if (!isPlaced) {
      shown.push(group);
      isPlaced = true;
    }
  }
  return shown;
}

/** How far a link got, lower is further; the order of {@link groupComputers}. */
function rankOf(link: PeerLink): number {
  if (link.state === "connected") return 0;
  if (link.state === "trying") return link.trouble === undefined ? 1 : 2;
  if (link.state === "looking") return 4;
  if (link.trouble === "noAnswer") return 5;
  if (link.trouble === "notFound") return 6;
  return 3;
}

/** The group of two or more own computers, with the link and traffic of {@link groupComputers}. */
function groupOf(own: readonly Peer[]): ShownPeer {
  const group: ShownPeer = {
    id: COMPUTERS_ID,
    name: "",
    albums: [],
    isOwnComputer: true,
    link: furthestOf(own).link,
    computers: own,
  };
  const connected = own.filter((peer) => peer.link.state === "connected");
  if (connected.length > 0) group.traffic = sumOf(connected);
  return group;
}

/** The first computer whose link is furthest. */
function furthestOf(own: readonly Peer[]): Peer {
  let furthest = own[0];
  for (const peer of own) {
    if (rankOf(peer.link) < rankOf(furthest.link)) furthest = peer;
  }
  return furthest;
}

/** The bytes of the connected computers, each direction added up; one without traffic adds 0. */
function sumOf(connected: readonly Peer[]): PeerTraffic {
  const total: PeerTraffic = { received: 0, sent: 0 };
  for (const peer of connected) {
    total.received += peer.traffic?.received ?? 0;
    total.sent += peer.traffic?.sent ?? 0;
  }
  return total;
}

interface ShownPeerOptions {
  id: string;
}

/**
 * The peer or group with that id:
 * - the id of a peer, also of a computer inside the group -> that peer as it is
 * - COMPUTERS_ID -> the group of {@link groupComputers}; undefined with fewer than two own computers
 * - any other id -> undefined
 */
export function shownPeer(
  peers: readonly Peer[],
  options: ShownPeerOptions,
): ShownPeer | undefined {
  if (options.id === COMPUTERS_ID) {
    return groupComputers(peers).find((peer) => peer.id === COMPUTERS_ID);
  }
  return peers.find((peer) => peer.id === options.id);
}

/**
 * The speeds with the group's added under COMPUTERS_ID:
 * - no group among `peers` -> the same speeds
 * - a group -> the sum of its computers' speeds, each direction on its own; a computer without a speed adds 0
 * - none of its computers has a speed -> no entry for the group
 */
export function withGroupSpeed(
  speeds: ReadonlyMap<string, PeerSpeed>,
  peers: readonly ShownPeer[],
): ReadonlyMap<string, PeerSpeed> {
  const withSpeeds = new Map(speeds);
  const group = peers.find((peer) => peer.id === COMPUTERS_ID && peer.computers !== undefined);
  if (group?.computers === undefined) return withSpeeds;
  const measured = group.computers.filter((computer) => speeds.has(computer.id));
  if (measured.length === 0) return withSpeeds;
  const total: PeerSpeed = { received: 0, sent: 0 };
  for (const computer of group.computers) {
    const speed = speeds.get(computer.id);
    total.received += speed?.received ?? 0;
    total.sent += speed?.sent ?? 0;
  }
  withSpeeds.set(COMPUTERS_ID, total);
  return withSpeeds;
}

/** How many of the group's computers are connected; 0 for a peer that is no group. */
export function connectedIn(group: ShownPeer): number {
  if (group.computers === undefined) return 0;
  return group.computers.filter((computer) => computer.link.state === "connected").length;
}
