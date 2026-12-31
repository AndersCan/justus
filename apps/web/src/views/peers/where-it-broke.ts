import type { PeerLink, PeerTrouble } from "@justus/core";

/** What must go right to reach somebody, in order. */
export const REACH_STEPS = ["online", "found", "answers", "linked"] as const;
export type ReachStep = (typeof REACH_STEPS)[number];

/** Whose side the trouble is on. */
export type Side = "yours" | "between" | "theirs";

export type Trouble = "offline" | PeerTrouble;

export interface Reach {
  /** How far it got: how many of `REACH_STEPS` are done, 0 to 4. */
  done: number;
  /** Set when it stopped there. */
  trouble?: Trouble;
  /** Set with `trouble`, unless nothing says where it broke. */
  side?: Side;
  /** A new try is under way. */
  isTrying: boolean;
}

interface ReachOptions {
  isOnline: boolean;
}

/** How far a try with this trouble got, and whose side stopped it. */
const reachOfTrouble: Record<PeerTrouble, Pick<Reach, "done" | "side">> = {
  notFound: { done: 1, side: "theirs" },
  noAnswer: { done: 2, side: "theirs" },
  blocked: { done: 3, side: "between" },
  mustWait: { done: 3, side: "between" },
  unclear: { done: 2 },
};

/** How far this phone got on the way to a peer, and where it broke. An open connection beats what the phone says of its internet. */
export function reachOf(link: PeerLink, options: ReachOptions): Reach {
  if (link.state === "connected") return { done: 4, isTrying: false };
  if (!options.isOnline) return { done: 0, trouble: "offline", side: "yours", isTrying: false };
  if (link.state === "looking") return { done: 1, isTrying: true };
  if (link.state === "trying" && link.trouble === undefined) return { done: 2, isTrying: true };
  const trouble = link.trouble ?? "unclear";
  return { ...reachOfTrouble[trouble], trouble, isTrying: link.state === "trying" };
}
