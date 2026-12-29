import type { OfferOthers, OfferSummary } from "@justus/core";
import { decideServing, isOut } from "../albums/serve-rule.ts";
import type { ServingAlbum } from "../albums/serving.ts";
import { type FriendMessage, MAX_OFFER_PEOPLE, peerName } from "./records.ts";

/** The Admin waits this long for a friend's phone to confirm an invite. */
export const OFFER_REACH_MS = 30_000;
/** The Admin resends the invite this often while waiting (the receiver is idempotent). */
export const OFFER_RESEND_MS = 2_000;
/** An invite that comes again within this time is the same one, sent again: a few resends can get lost. */
export const SECOND_OFFER_MS = 5 * OFFER_RESEND_MS;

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

interface AlbumHere {
  notice?: { kind: string };
  lifecycle?: string;
}

/** Whether this phone is deleting its copy of the album. */
export function isBeingDeleted(album: AlbumHere): boolean {
  const { lifecycle } = album;
  return lifecycle === "leaving" || lifecycle === "deleting";
}

/** Whether only a copy is left on this phone: the person was removed from the album, or the copy is being deleted. */
export function isCopyOnly(album: AlbumHere): boolean {
  return album.notice?.kind === "removed" || isBeingDeleted(album);
}

interface KnownPeople {
  isFriend: boolean;
  albumAdmins: ReadonlySet<string>;
  /** Everybody whose drive was read since the app started, also of an album this phone left. */
  metSinceStart: ReadonlySet<string>;
  /** The albums this phone is in. */
  albums: readonly Pick<ServingAlbum, "serving" | "unknownHolders">[];
}

/**
 * A phone shows an invite from a friend, or from someone it shares an album with. While it does not know yet who
 * is in its albums it says nothing: a refusal is final.
 */
export function answerToOffer(
  sender: string,
  known: KnownPeople,
): "show" | "refuse" | "sayNothing" {
  const { isFriend, albumAdmins, metSinceStart, albums } = known;
  if (isFriend || albumAdmins.has(sender)) return "show";
  const places = albums.map(({ serving, unknownHolders }) => {
    const { isServed, reason } = decideServing(sender, serving);
    return { isServed, isOut: isOut(reason), isUnread: !serving.areListsRead, unknownHolders };
  });
  if (places.some(({ isServed }) => isServed)) return "show";
  const isKnown = !places.some((place) => place.isOut || place.isUnread);
  if (isKnown && metSinceStart.has(sender)) return "show";
  const mayBeIn = places.some((place) => {
    return !place.isOut && (place.isUnread || place.unknownHolders.size > 0);
  });
  return mayBeIn ? "sayNothing" : "refuse";
}

/** An invite this phone said nothing to yet, and who proved to have sent it. */
export type UnsureOffer = {
  connId: number;
  sender: string;
  offer: Extract<FriendMessage, { kind: "offer" }>;
};
/** Only while this phone reads who is in its albums; one that is pushed out is sent again. */
export const MAX_UNSURE_OFFERS = 50;
/** One sender cannot push out the invites of the others. */
export const MAX_UNSURE_PER_SENDER = 10;

/** `offers` with `incoming` last, in place of the same invite; past a cap the oldest go, and nobody is told. */
export function holdUnsure(
  offers: readonly UnsureOffer[],
  incoming: UnsureOffer,
): readonly UnsureOffer[] {
  const { sender, offer } = incoming;
  const held = [...withoutUnsure(offers, { sender, code: offer.code }), incoming];
  const fromSender = held.filter((each) => each.sender === sender);
  const kept = new Set(fromSender.slice(-MAX_UNSURE_PER_SENDER));
  const fair = held.filter((each) => each.sender !== sender || kept.has(each));
  return fair.slice(-MAX_UNSURE_OFFERS);
}

export interface UnsureOfferId {
  sender: string;
  code: string;
}

/** `offers` without the invite its sender took back. */
export function withoutUnsure(
  offers: readonly UnsureOffer[],
  options: UnsureOfferId,
): readonly UnsureOffer[] {
  const { sender, code } = options;
  return offers.filter((each) => each.sender !== sender || each.offer.code !== code);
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
