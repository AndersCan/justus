/**
 * Whom a step of the network is about. The network speaks of topics and of phone keys that are new at each start of an
 * app; the page speaks of people.
 */
import type { PeerTrouble } from "@justus/core";
import type { ConnectWhy } from "../connect-why";
import type { ConnTraffic, TrailStep } from "../ports/peer-watch";
import type { Person } from "./contacts";

const TROUBLE_OF: Record<ConnectWhy, PeerTrouble> = {
  "no-answer": "noAnswer",
  "no-direct-link": "blocked",
  "both-routers-changing": "blocked",
  "must-wait": "mustWait",
  "stopped-early": "unclear",
  other: "unclear",
};

/** What a failed try tells the person. */
export function troubleOf(why: ConnectWhy): PeerTrouble {
  return TROUBLE_OF[why];
}

export interface PhoneOfOptions {
  person: Person;
}

export interface PhoneOwners {
  /** Notes where a phone was found (`found` steps); every other step changes nothing. */
  noteStep(step: TrailStep): void;
  /** Notes who said to be behind each open connection; an entry without `identity` changes nothing. */
  noteTraffic(traffic: readonly ConnTraffic[]): void;
  /**
   * Whether the phone `peerKey` is `person`'s. What the phone proved beats the rest; before that it is the phone they had
   * last, or one that announced itself where only theirs do.
   */
  isPhoneOf(peerKey: string, options: PhoneOfOptions): boolean;
  /** Also true for a phone that answered an invite of theirs and did not prove yet who it is: likely theirs, not surely. */
  mayBePhoneOf(peerKey: string, options: PhoneOfOptions): boolean;
  /** Whether the phone `peerKey` proved to be somebody else's than `person`'s. */
  isOfAnother(peerKey: string, options: PhoneOfOptions): boolean;
}

/** Remembers the last `MOST_PHONES` phones it heard of; the one not heard of for longest goes first. */
export const MOST_PHONES = 500;

interface PhoneNote {
  /** A phone is on a topic for each of its albums. */
  topics: Set<string>;
  identity?: string;
}

export function createPhoneOwners(): PhoneOwners {
  const notes = new Map<string, PhoneNote>();

  function heard(peerKey: string): PhoneNote {
    const note = notes.get(peerKey) ?? { topics: new Set() };
    notes.delete(peerKey);
    notes.set(peerKey, note);
    if (notes.size > MOST_PHONES) {
      for (const oldest of notes.keys()) {
        notes.delete(oldest);
        break;
      }
    }
    return note;
  }

  function isPhoneOf(peerKey: string, options: PhoneOfOptions): boolean {
    const { person } = options;
    const note = notes.get(peerKey);
    if (note?.identity !== undefined && person.identities.length > 0) {
      return person.identities.includes(note.identity);
    }
    if (person.peerKeys.includes(peerKey)) return true;
    return person.topics.some((topic) => note?.topics.has(topic));
  }

  return {
    noteStep(step: TrailStep): void {
      if (step.type !== "found") return;
      heard(step.peerKey).topics.add(step.topic);
    },
    noteTraffic(traffic: readonly ConnTraffic[]): void {
      for (const entry of traffic) {
        if (!entry.identity) continue;
        heard(entry.peerKey).identity = entry.identity;
      }
    },
    isPhoneOf,
    mayBePhoneOf(peerKey: string, options: PhoneOfOptions): boolean {
      if (isPhoneOf(peerKey, options)) return true;
      const note = notes.get(peerKey);
      if (note === undefined || note.identity !== undefined) return false;
      return options.person.inviteTopics.some((topic) => note.topics.has(topic));
    },
    isOfAnother(peerKey: string, options: PhoneOfOptions): boolean {
      const { identities } = options.person;
      const identity = notes.get(peerKey)?.identity;
      return identity !== undefined && identities.length > 0 && !identities.includes(identity);
    },
  };
}
