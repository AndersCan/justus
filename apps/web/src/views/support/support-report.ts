import type { Peer, PeersReport } from "@justus/core";
import { statusWords } from "../peers/peer-words";
import { reachOf } from "../peers/where-it-broke";

/** The address of Justus support. */
export const SUPPORT_EMAIL = "cankodeas@gmail.com";

/** The most peers a report names: a longer mail link does not open in every mail app. */
export const PEERS_NAMED = 30;

export interface SupportReportInput {
  /** Where the phone stands with everyone; undefined when it did not say. */
  peers: PeersReport | undefined;
  /** The peer the person had open; undefined when they came from Help. */
  aboutId: string | undefined;
  /** Undefined when this phone has not said what it is on. */
  isOnMobileData: boolean | undefined;
  /** When it is written, epoch ms. */
  at: number;
  /** The version people see in the store. */
  version: string;
  userAgent: string;
}

/**
 * The phone's system and model, out of a browser's user agent.
 * - `Mozilla/5.0 (Linux; Android 15; Pixel 8 Build/AP3A.1; wv) AppleWebKit/…` -> `Linux; Android 15; Pixel 8`
 * - `Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) …` -> `iPhone; CPU iPhone OS 18_2 like Mac OS X`
 * - a model with its own, as `moto g(7) power` -> kept whole
 * - no text in parentheses -> the whole user agent
 */
export function phoneOf(userAgent: string): string {
  const inside = /\(((?:[^()]|\([^()]*\))+)\)/.exec(userAgent);
  if (inside === null) return userAgent;
  const withoutBuild = inside[1].replace(/ Build\/[^;]*/, "");
  const parts = withoutBuild.split("; ");
  const kept = parts.filter((part) => part !== "wv");
  return kept.join("; ");
}

/**
 * The plain text sent to support, in English: no name, ID, key, address or album. Lines are joined by newlines.
 * The address stands first, for a phone without a mail app, where the person copies the text.
 * Peers follow the order of the Peers page, the one opened first; at most {@link PEERS_NAMED} are named.
 */
export function supportReport(input: SupportReportInput): string {
  const { version, userAgent, at, peers, aboutId, isOnMobileData } = input;
  const lines = [`To: ${SUPPORT_EMAIL}`, `Justus ${version}`, phoneOf(userAgent), timeOf(at)];
  if (peers !== undefined) {
    const internet = peers.isOnline ? "yes" : "no";
    lines.push(`Internet: ${internet}`);
  }
  if (isOnMobileData !== undefined) {
    const mobile = isOnMobileData ? "yes" : "no";
    lines.push(`Mobile data: ${mobile}`);
  }
  lines.push("", ...peerLinesOf(peers, { aboutId }));
  return lines.join("\n");
}

/** The time in UTC to the minute, as `2027-01-01 10:42 UTC`. */
function timeOf(at: number): string {
  const iso = new Date(at).toISOString();
  const day = iso.slice(0, 10);
  const minute = iso.slice(11, 16);
  return `${day} ${minute} UTC`;
}

interface PeerLinesOptions {
  aboutId: string | undefined;
}

/** One line per peer: the one the person had open first, then the people, then their computers. */
function peerLinesOf(peers: PeersReport | undefined, options: PeerLinesOptions): string[] {
  if (peers === undefined) return ["Peers: couldn't read"];
  if (peers.peers.length === 0) return ["Peers: none"];
  const about = peers.peers.find((peer) => peer.id === options.aboutId);
  const others = peers.peers.filter((peer) => peer !== about);
  const people = others.filter((peer) => peer.isOwnComputer !== true);
  const computers = others.filter((peer) => peer.isOwnComputer === true);
  const aboutPart = about === undefined ? [] : [aboutLabeled(about)];
  const peopleNamed = numbered("Person", { peers: people });
  const computersNamed = numbered("Computer", { peers: computers });
  const named = [...aboutPart, ...peopleNamed, ...computersNamed];
  const lines: string[] = [];
  for (const { who, peer } of named.slice(0, PEERS_NAMED)) {
    const status = statusOf(peer, { isOnline: peers.isOnline });
    lines.push(`${who}: ${status}`);
  }
  const more = named.length - PEERS_NAMED;
  if (more > 0) lines.push(`and ${more} more`);
  return lines;
}

interface NumberedOptions {
  peers: Peer[];
}

/** Each peer with its label and number, counting from 1 in the order given. */
function numbered(label: string, options: NumberedOptions): { who: string; peer: Peer }[] {
  const named: { who: string; peer: Peer }[] = [];
  for (const [index, peer] of options.peers.entries()) {
    const number = index + 1;
    named.push({ who: `${label} ${number}`, peer });
  }
  return named;
}

/** The peer the person had open, labelled as this person or this computer. */
function aboutLabeled(peer: Peer): { who: string; peer: Peer } {
  const who = peer.isOwnComputer === true ? "This computer" : "This person";
  return { who, peer };
}

interface StatusOfOptions {
  isOnline: boolean;
}

/** What the Peers page says of one peer, with the status of the failed try it is retrying. */
function statusOf(peer: Peer, options: StatusOfOptions): string {
  const reach = reachOf(peer.link, { isOnline: options.isOnline });
  const status = statusWords(reach, { speed: undefined });
  const trouble = peer.link.trouble;
  if (!reach.isTrying || trouble === undefined) return status;
  const failed = reachOf({ state: "stuck", trouble }, { isOnline: true });
  const before = statusWords(failed, { speed: undefined });
  return `${status} (before: ${before})`;
}

interface SupportMailOptions {
  subject: string;
}

/**
 * The mailto link to {@link SUPPORT_EMAIL} with the report in the body. Nothing is sent until the person sends it.
 * Both parts are percent-encoded; the body starts with two empty lines for the person to write in.
 */
export function supportMail(report: string, options: SupportMailOptions): string {
  const subject = encodeURIComponent(options.subject);
  const text = report.replace(/\r?\n/g, "\r\n");
  const body = encodeURIComponent(`\r\n\r\n${text}`);
  return `mailto:${SUPPORT_EMAIL}?subject=${subject}&body=${body}`;
}
