import type { JoinRequest, OfferSummary, SyncStatus } from "@justus/core";
import { presenceOf, type PresenceClock } from "./presence";
import { formatRelative } from "./time";

import type { TemplateResult } from "lit-html";
import { copy, t } from "../copy/copy";
export type Person = {
  key: string;
  /** The name shown: your friend name for them when saved, else their own. */
  name: string;
  /** The name they publish themselves. */
  ownName: string;
  /** The name they joined this album with. Unset for you and the Admin. */
  joinedAs?: string;
  /** Their identity key, the same in every album. Unset for older apps. */
  identity?: string;
  /** Saved on this device as a friend. */
  friend: boolean;
  /** Saved friend name this non-friend's own name equals. */
  clash?: string;
  /** The row can be tapped to open the friend sheet. */
  tappable: boolean;
  /** Their seat in the album's palette, written by the Admin. Unset until they have one. */
  color?: number;
  admin: boolean;
  /** On the Admin's row of an album handed on: the name of the Admin before them. */
  handedBy?: string;
  /** Accepted as a Viewer: sees every photo, adds no photos. */
  viewer: boolean;
  /** What the row's line says this person can do. The own row follows the
   * album; "waiting" is the own row before the Admin accepts, and shows the waiting line. */
  role: "admin" | "collaborator" | "viewer" | "waiting";
  you: boolean;
  /** Connected now, or lost under 30 s ago (the phone-off rule in presence.ts). For presence words and dots; never for a sentence that promises "now". */
  connected: boolean;
  /** This phone has an open connection to theirs at this moment; no 30 s grace. False when unknown. Read by sentences that promise "now", such as the Delete sheet. */
  connectionOpen: boolean;
  /** "connected", "last seen 2h ago" or "not connected yet"; empty on your own row. */
  presence: string;
  /** The row prints its presence words: always when the phone is not connected, else only for a same-name row. False on your own row. */
  showPresence: boolean;
  /** Another row shows the same name, so the row prints its presence words. Unset otherwise. */
  sameName?: true;
  /** On the Admin's phone, for a Viewer: their ask to add photos is waiting (`asking`), or the Admin put it away (`putAway`). Unset otherwise. */
  ask?: "asking" | "putAway";
  /** When the waiting ask was made (ms epoch). Set with `ask: "asking"`. */
  askedAt?: number;
};

/** A pending join request with the name to show: your friend name for the
 * asker when their identity key is a saved friend. */
export type RequestRow = JoinRequest & {
  name: string;
  friend: boolean;
  clash?: string;
  /** Presence of the most recent person already in, not this phone, who shows the asker's name. Set only by buildPeople. */
  sameNameIn?: string;
};

export type People = {
  people: Person[];
  /** Pending join requests for the active album (Admin only). */
  requests: RequestRow[];
};

export function nameKey(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

/** The saved friend name a non-friend's typed name equals, ignoring case and
 * spacing. undefined when none matches. */
export function clashFriend(name: string, friends: Record<string, string>): string | undefined {
  const key = nameKey(name);
  if (key === "") return undefined;
  let found: string | undefined;
  for (const saved of Object.values(friends)) {
    if (nameKey(saved) === key && (found === undefined || saved < found)) found = saved;
  }
  return found;
}

/** One request as its row shows it: the saved friend name when known, a lookalike warning otherwise. */
export function requestRowOf(r: JoinRequest, friends: Record<string, string>): RequestRow {
  const friendName = r.requesterIdentity !== undefined ? friends[r.requesterIdentity] : undefined;
  const friend = friendName !== undefined;
  const clash = friend ? undefined : clashFriend(r.requesterName, friends);
  return {
    ...r,
    name: friendName ?? r.requesterName,
    friend,
    ...(clash !== undefined && { clash }),
  };
}

/** The line above the requests: how many asked by link, from 2 up. Each card carries its own check. */
export function requestsHint(rows: RequestRow[]): string {
  const links = rows.filter((r) => r.viaInvite === true).length;
  return links < 2 ? "" : copy("album.people_asked_with_link", { count: links });
}

/** Presence line for one member. Wording is "connected", never "online". */
export function presenceWords(
  m: { connected: boolean; lastSeenAt?: number },
  clock: PresenceClock,
): string {
  const kind = presenceOf(m, clock);
  if (kind === "connected") return copy("people.connected");
  if (kind === "neverConnected" || m.lastSeenAt === undefined)
    return copy("people.not_connected_yet");
  return copy("people.last_seen", { when: formatRelative(m.lastSeenAt, clock.now) });
}

function ownRole(folder: SyncStatus["folder"] | undefined): Person["role"] {
  if (folder?.pending) return "waiting";
  if (folder?.role === "creator") return "admin";
  if (folder?.role === "reader") return "viewer";
  return "collaborator";
}

function otherRole(m: { admin: boolean; viewer?: boolean }): Person["role"] {
  if (m.admin) return "admin";
  return m.viewer === true ? "viewer" : "collaborator";
}

/** The row plus the presence of the most recent person already in who shows its name from another phone. */
function withSameName(
  row: RequestRow,
  people: readonly Person[],
  members: SyncStatus["members"],
): RequestRow {
  const key = nameKey(row.name);
  if (key === "") return row;
  const seen = (k: string) => {
    const m = members.find((x) => x.key === k);
    return m?.connected ? Infinity : (m?.lastSeenAt ?? 0);
  };
  let best: Person | undefined;
  for (const p of people) {
    if (p.you || nameKey(p.name) !== key || p.key === row.requesterKey) continue;
    if (p.identity !== undefined && p.identity === row.requesterIdentity) continue;
    if (best === undefined || seen(p.key) > seen(best.key)) best = p;
  }
  return best === undefined ? row : { ...row, sameNameIn: best.presence };
}

/** The name this phone shows for someone else: the friend name you saved for their identity, else their own, else "Unknown device". */
export function shownName(
  m: { name: string; identity?: string },
  friends: Readonly<Record<string, string>>,
): string {
  const friendName = m.identity !== undefined ? friends[m.identity] : undefined;
  return friendName ?? (m.name || copy("people.unknown_device"));
}

/** The Viewers asking to add photos, in member order, for the Admin to answer. */
export function addAsksOf(
  status: SyncStatus,
  friends: Readonly<Record<string, string>>,
): { key: string; name: string; askedAt: number }[] {
  if (status.folder.role !== "creator") return [];
  return status.members.flatMap((m) =>
    m.viewer && m.askedToAdd !== undefined
      ? [{ key: m.key, name: shownName(m, friends), askedAt: m.askedToAdd }]
      : [],
  );
}

/** Who the Admin lets in, as the ask named them. */
export type LetIn = { folderId: string; requesterKey: string; requesterIdentity?: string };

interface WithLetInOptions {
  letIn: readonly LetIn[];
}

/** The status, with the identity from the ask for everybody just let in: the member list has a person before it knows who they are. */
export function withLetIn(status: SyncStatus | null, options: WithLetInOptions): SyncStatus | null {
  if (status === null) return status;
  const letIn = options.letIn.filter(({ folderId }) => folderId === status.folder.id);
  if (letIn.length === 0) return status;
  const identities = new Map(
    letIn.map((each) => [each.requesterKey.toLowerCase(), each.requesterIdentity]),
  );
  const members = status.members.map((member) => {
    const identity = member.identity ?? identities.get(member.key.toLowerCase());
    return identity === undefined ? member : { ...member, identity };
  });
  return { ...status, members };
}

/** View-model for the People sheet. The first member the
 * backend reports is this device, which always counts as connected. */
export function buildPeople(
  status: SyncStatus | null,
  requests: JoinRequest[],
  friends: Record<string, string> = {},
  clock: PresenceClock,
): People {
  const members = status?.members ?? [];
  const asksAreMine = status?.folder?.role === "creator";
  const people = members
    .map((m, i): Person => {
      const you = i === 0;
      const ownName = m.name || copy("people.unknown_device");
      const friendName = !you && m.identity !== undefined ? friends[m.identity] : undefined;
      const friend = friendName !== undefined;
      const clash = !you && !friend ? clashFriend(ownName, friends) : undefined;
      return {
        key: m.key,
        name: you ? ownName : shownName(m, friends),
        ownName,
        identity: m.identity,
        ...(m.joinedAs !== undefined && { joinedAs: m.joinedAs }),
        friend,
        ...(clash !== undefined && { clash }),
        tappable: !you && m.identity !== undefined,
        ...(m.color !== undefined && { color: m.color }),
        admin: m.admin,
        ...(m.handedBy !== undefined && { handedBy: m.handedBy }),
        viewer: m.viewer === true,
        role: you ? ownRole(status?.folder) : otherRole(m),
        you,
        connected: you || presenceOf(m, clock) === "connected",
        // LIMITATION(#1288): a phone that vanishes without closing its connection still reads as
        // open for 17-18 s, until the connection times out, so the Delete sheet can say "now" then.
        connectionOpen: you || m.connected,
        presence: you ? "" : presenceWords(m, clock),
        showPresence: !you && presenceOf(m, clock) !== "connected",
        ...(asksAreMine &&
          m.viewer &&
          m.askedToAdd !== undefined && { ask: "asking" as const, askedAt: m.askedToAdd }),
        ...(asksAreMine && m.viewer && m.askPutAway === true && { ask: "putAway" as const }),
      };
    })
    .sort((a, b) => Number(b.you) - Number(a.you) || Number(b.admin) - Number(a.admin));
  const counts = new Map<string, number>();
  for (const p of people) counts.set(nameKey(p.name), (counts.get(nameKey(p.name)) ?? 0) + 1);
  for (const p of people)
    if ((counts.get(nameKey(p.name)) ?? 0) > 1) {
      p.sameName = true;
      p.showPresence = !p.you;
    }
  const folderId = status?.folder.id;
  const isAdmin = status?.folder.role === "creator";
  return {
    people,
    requests: isAdmin
      ? requests
          .filter((r) => r.folderId === folderId)
          .map((r) => withSameName(requestRowOf(r, friends), people, members))
      : [],
  };
}

/** Names joined for a sentence: "Ann", "Ann and Bo", "Ann, Bo and Cy". */
export function nameList(names: readonly string[]): string {
  if (names.length < 2) return names[0] ?? "";
  return copy("album.and", {
    others: names.slice(0, -1).join(", "),
    last: names[names.length - 1],
  });
}

/** An invite's "With …" line, your saved friends first. None when too few names to word it. */
export function invitePeopleLine(
  offer: OfferSummary,
  friends: Readonly<Record<string, string>>,
): TemplateResult | undefined {
  const count = offer.others?.count ?? 0;
  const listed = (offer.others?.people ?? []).map((p) => {
    const saved = p.identity !== undefined ? friends[p.identity] : undefined;
    return { name: saved ?? p.name, friend: saved !== undefined };
  });
  const [a, b, c] = listed
    .sort((x, y) => Number(y.friend) - Number(x.friend))
    .map((p) => p.name)
    .filter((name) => name !== "");
  if (a === undefined) return undefined;
  if (count === 1) return t("albums.invite_with_one", { a });
  if (b === undefined) return undefined;
  if (count === 2) return t("albums.invite_with_two", { a, b });
  if (count === 3 && c !== undefined) return t("albums.invite_with_three", { a, b, c });
  return t("albums.invite_with_more", { a, b, n: count - 2 });
}
