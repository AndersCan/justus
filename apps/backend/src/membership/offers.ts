import type { OfferOthers, OfferSummary } from "@justus/core";
import { MAX_OFFER_PEOPLE, peerName } from "./records.ts";

/** The Admin waits this long for a friend's phone to confirm an invite. */
export const OFFER_REACH_MS = 30_000;
/** The Admin resends the invite this often while waiting (the receiver is idempotent). */
export const OFFER_RESEND_MS = 2_000;

/** A phone holds at most this many invites from one sender; the oldest are dropped. */
export const MAX_OFFERS_PER_SENDER = 20;

/** `offers` with `incoming` added; an invite with the same code and Admin replaces the old one. */
export function holdOffer(offers: OfferSummary[], incoming: OfferSummary): OfferSummary[] {
  const rest = offers.filter((o) => !(o.code === incoming.code && o.owner === incoming.owner));
  const fromSender = rest.filter((o) => o.owner === incoming.owner);
  const drop = new Set(
    fromSender.slice(0, Math.max(0, fromSender.length - MAX_OFFERS_PER_SENDER + 1)),
  );
  return [...rest.filter((o) => !drop.has(o)), incoming];
}

/** An invite this phone declined; kept until the Admin's phone confirms it. */
export type DeclinedOffer = { code: string; owner: string };

/** `list` with `incoming` last; the same code and owner is replaced, and at most MAX_OFFERS_PER_SENDER stay per owner, oldest first out. */
export function holdDeclined(list: DeclinedOffer[], incoming: DeclinedOffer): DeclinedOffer[] {
  const rest = list.filter((d) => !(d.code === incoming.code && d.owner === incoming.owner));
  const fromOwner = rest.filter((d) => d.owner === incoming.owner);
  const drop = new Set(
    fromOwner.slice(0, Math.max(0, fromOwner.length - MAX_OFFERS_PER_SENDER + 1)),
  );
  return [...rest.filter((d) => !drop.has(d)), incoming];
}

/** The people an invite to `recipient` names: everyone on the album's lists but
 * the Admin and `recipient`, earliest first. A key on both lists counts once, as
 * its first entry. Undefined when nobody else is in. */
export function offerOthers(
  entries: { key: string; name: string; addedAt: number }[],
  options: {
    adminKey: string;
    recipient: string;
    identityOf: (key: string) => string | undefined;
  },
): OfferOthers | undefined {
  const { adminKey, recipient, identityOf } = options;
  const byKey = new Map<string, { key: string; name: string; addedAt: number }>();
  for (const e of entries) if (!byKey.has(e.key)) byKey.set(e.key, e);
  const others = [...byKey.values()]
    .filter((e) => e.key !== adminKey && identityOf(e.key) !== recipient)
    .sort((x, y) => x.addedAt - y.addedAt);
  if (others.length === 0) return undefined;
  const people = others.flatMap((e) => {
    const name = peerName(e.name, "");
    const identity = identityOf(e.key);
    return name ? [{ name, ...(identity ? { identity } : {}) }] : [];
  });
  return { count: others.length, people: people.slice(0, MAX_OFFER_PEOPLE) };
}

/** True when a phone may show an invite from `sender`: a friend, or someone it already shares an album with. */
export function mayShowOfferFrom(
  sender: string,
  known: { isFriend: boolean; coMembers: Set<string>; albumAdmins: Set<string> },
): boolean {
  return known.isFriend || known.coMembers.has(sender) || known.albumAdmins.has(sender);
}

/**
 * The identities a phone counts as co-members: those its presence has heard, and those its albums list. A list
 * names a member before that member's device text reaches this phone, so an invite from them is not refused then.
 */
export function coMemberIdentities(
  heard: Iterable<string>,
  listed: Iterable<Readonly<Record<string, string>>>,
): Set<string> {
  const out = new Set(heard);
  for (const holders of listed) for (const identity of Object.values(holders)) out.add(identity);
  return out;
}

/** A friend invite nobody answered waits this long on the Admin's phone. */
export const OFFER_HOLD_MS = 7 * 24 * 60 * 60 * 1000;
/** An album keeps at most this many waiting friend invites; the oldest go first. */
export const MAX_OWED_PER_ALBUM = 20;

/** Waiting friend invites of one album: identity → when it started waiting (ms). */
export type OwedOffers = Record<string, number>;

/** `owed` with `identity` waiting since `now`; past the cap the oldest entries go. */
export function holdOwed(owed: OwedOffers | undefined, identity: string, now: number): OwedOffers {
  const next: OwedOffers = { ...owed, [identity]: now };
  const byAge = Object.entries(next).sort((a, b) => a[1] - b[1]);
  return Object.fromEntries(byAge.slice(Math.max(0, byAge.length - MAX_OWED_PER_ALBUM)));
}

export interface DeclinedFriendOptions {
  identity: string;
}

/** `declined` with `identity` last (moved there if listed); past MAX_OWED_PER_ALBUM the oldest go. */
export function holdDeclinedFriend(
  declined: string[] | undefined,
  options: DeclinedFriendOptions,
): string[] {
  const { identity } = options;
  const next = [...(declined ?? []).filter((d) => d !== identity), identity];
  return next.slice(Math.max(0, next.length - MAX_OWED_PER_ALBUM));
}

/** `declined` without `identity`; undefined when none are left. */
export function withoutDeclinedFriend(
  declined: string[] | undefined,
  options: DeclinedFriendOptions,
): string[] | undefined {
  const { identity } = options;
  const left = (declined ?? []).filter((d) => d !== identity);
  return left.length > 0 ? left : undefined;
}

/** The roles of friends still invited or waiting; `undefined` when none are left. */
export function keepInvitedRoles(
  roles: Record<string, "reader" | "member"> | undefined,
  invited: string[] | undefined,
  owed: OwedOffers | undefined,
): Record<string, "reader" | "member"> | undefined {
  if (!roles) return undefined;
  const kept = Object.fromEntries(
    Object.entries(roles).filter(([id]) => invited?.includes(id) || owed?.[id] !== undefined),
  );
  return Object.keys(kept).length > 0 ? kept : undefined;
}

/** The entries of `owed` that have not expired. A time too far ahead of `now` (a clock jump) is dropped. */
export function liveOwed(owed: OwedOffers | undefined, now: number): OwedOffers {
  const live: OwedOffers = {};
  for (const [identity, heldAt] of Object.entries(owed ?? {})) {
    if (now - heldAt < OFFER_HOLD_MS && heldAt <= now + OFFER_HOLD_MS) live[identity] = heldAt;
  }
  return live;
}

/** `owed` without `identity`; `undefined` when nothing is left. */
export function dropOwed(owed: OwedOffers | undefined, identity: string): OwedOffers | undefined {
  if (!owed) return undefined;
  const { [identity]: _gone, ...rest } = owed;
  return Object.keys(rest).length > 0 ? rest : undefined;
}
