import type {
  HolderMember,
  InAlbumHolders,
  Photo,
  PhotoHolders,
  PhotoMember,
  QuietHolder,
} from "@justus/core";

import { copy } from "../copy/copy";
import { nameKey, nameList, shownName } from "./people";
import { presenceOf } from "./presence";
import { formatDay } from "./time";
/** Longest text the one-line "who has it" row shows before it falls back to a count. */
const LIMIT = 36;

export interface HoldersLine {
  text: string;
  tappable: boolean;
}

/** The one line on photo detail that says whose phones have a full copy, whose have the preview, and whose are still to get it. `now` ages friends' phones with the same rule Members uses. */
export function holdersLine(h: PhotoHolders | undefined, now: number): HoldersLine {
  const line = baseLine(h);
  return h?.kind === "inAlbum" ? withClauses(line, h, now) : line;
}

/** The same line for a video. A video comes when a person plays it, so it is on its way to nobody by itself. */
export function videoHoldersLine(h: PhotoHolders, now: number): HoldersLine {
  if (h.kind === "removed") return baseLine(h);
  if (isOnlyHere(h)) return { text: copy("holders.video_only_here"), tappable: true };
  const line = h.here ? baseLine(h) : { text: videoElsewhere(h), tappable: true };
  return withClauses(line, { ...h, waiting: [] }, now);
}

/** Whether every phone in the album said what it has, there is another one, and only this one has the video. */
function isOnlyHere(holders: InAlbumHolders): boolean {
  const known = holders.others.length + holders.quiet.length + holders.former.length;
  const isSaid = known + holders.unsure.length === 0;
  return holders.here && isSaid && holders.waiting.length + holders.previews.length > 0;
}

/** Whose phones have a video this phone does not have. The row wraps, so names are not cut to a length. */
function videoElsewhere(h: InAlbumHolders): string {
  const count = h.others.length + h.former.length;
  if (count === 0) return copy("holders.video_comes_when_played");
  const isNamed = h.former.length === 0 && count <= 3;
  const names = isNamed ? nameList(h.others.map((m) => `${m.name}'s`)) : String(count);
  return copy("holders.video_on_names", { names, n: count });
}

/** Adds who is still to get it and who had it last. */
function withClauses(line: HoldersLine, h: InAlbumHolders, now: number): HoldersLine {
  const reached = h.here ? h.waiting.filter((m) => presenceOf(m, { now }) === "connected") : [];
  const away = h.here ? h.waiting.filter((m) => presenceOf(m, { now }) !== "connected") : [];
  const onItsWay = reached.length > 0 ? onItsWayClause(reached) : "";
  const waitingFor = away.length > 0 ? waitingForClause(away) : "";
  const unsaid = h.unsure.length > 0;
  let text =
    h.here &&
    h.others.length + h.former.length === 0 &&
    (h.quiet.length > 0 || ((onItsWay !== "" || waitingFor !== "") && !unsaid))
      ? copy("holders.on_your_phone_removed")
      : line.text;
  if (onItsWay !== "") text = copy("holders.line_and_waiting", { line: text, waiting: onItsWay });
  if (waitingFor !== "")
    text = copy("holders.line_and_waiting", { line: text, waiting: waitingFor });
  if (h.quiet.length > 0) {
    const quiet = h.quiet
      .map((m) =>
        copy("holders.quiet_one_when", { name: `${m.name}'s`, when: formatDay(m.lastSeenAt, now) }),
      )
      .join(", ");
    text = copy("holders.line_and_quiet", { line: text, quiet });
  }
  return { text, tappable: true };
}

/** `say` words the clause for some names and a count, such as "On its way to Ben's phone"; the names give way to a count when they are many, alike or long. */
function phonesClause(
  members: readonly PhotoMember[],
  say: (names: string, n: number) => string,
): string {
  const names = members.map((m) => `${m.name}'s`);
  const distinct = new Set(members.map((m) => nameKey(m.name))).size === members.length;
  if (names.length <= 3 && distinct) {
    const text = say(nameList(names), names.length);
    if (text.length <= LIMIT) return text;
  }
  return say(String(members.length), members.length);
}

/** "On its way to Ben's phone", or "On its way to 4 phones". */
function onItsWayClause(members: readonly PhotoMember[]): string {
  return phonesClause(members, (names, n) => copy("holders.on_its_way_to_names", { names, n }));
}

/** "Waiting for Ben's phone", or "Waiting for 4 phones": friends whose phones are off. */
function waitingForClause(members: readonly PhotoMember[]): string {
  return phonesClause(members, (names, n) => copy("holders.waiting_for_names", { names, n }));
}

function baseLine(h: PhotoHolders | undefined): HoldersLine {
  if (!h) return { text: copy("holders.can_t_tell_who_has"), tappable: false };
  if (h.kind === "removed") {
    return {
      text: h.here ? copy("holders.on_your_phone_removed") : copy("holders.arriving_on_your_phone"),
      tappable: true,
    };
  }
  const k = h.others.length + h.former.length;
  const names = h.others.map((m) => `${m.name}'s`);
  const distinct = new Set(h.others.map((m) => nameKey(m.name))).size === h.others.length;
  const named = h.former.length === 0 && names.length >= 1 && names.length <= 3 && distinct;
  if (h.here) {
    if (k === 0) {
      return {
        text:
          h.unsure.length > 0
            ? copy("holders.on_your_phone_others_haven")
            : copy("holders.only_on_your_phone"),
        tappable: true,
      };
    }
    if (h.others.length === 0 && h.former.length === 1) {
      return {
        text: copy("holders.on_your_phone_name_removed", { name: h.former[0] }),
        tappable: true,
      };
    }
    if (named) {
      const text = copy("holders.on_and_your_phone", { names: names.join(", ") });
      if (text.length <= LIMIT) return { text, tappable: true };
    }
    return { text: copy("holders.on_your_phone_and", { k }), tappable: true };
  }
  if (k === 0) return { text: copy("holders.arriving_on_your_phone"), tappable: true };
  if (named && names.length === 1) {
    const text = copy("holders.on_phone_arriving_on_yours", { name: names[0] });
    if (text.length <= LIMIT) return { text, tappable: true };
  }
  return {
    text: copy("holders.on_arriving_on_yours", { k }),
    tappable: true,
  };
}

export type HoldersSheetRows = {
  /** True when this phone is still waiting for its copy. */
  youArriving: boolean;
  others: HolderMember[];
  quiet: QuietHolder[];
  unsure: HolderMember[];
  waiting: HolderMember[];
  previews: HolderMember[];
  former: string[];
  left: string[];
};

/** What the details sheet lists; empty sections are left out by the view. */
export function holdersSheetRows(h: PhotoHolders | undefined): HoldersSheetRows {
  if (h?.kind === "removed") {
    return {
      youArriving: !h.here,
      others: [],
      quiet: [],
      unsure: [],
      waiting: [],
      previews: [],
      former: [],
      left: [],
    };
  }
  return {
    youArriving: !h?.here,
    others: h?.others ?? [],
    quiet: h?.quiet ?? [],
    unsure: h?.unsure ?? [],
    waiting: h?.waiting ?? [],
    previews: h?.previews ?? [],
    former: h?.former ?? [],
    left: h?.left ?? [],
  };
}

/** Whether there is nobody but you to say anything about, in an album you are still in. */
export function isOnlyYours(holders: PhotoHolders): boolean {
  if (holders.kind === "removed" || !holders.here) {
    return false;
  }
  const { others, quiet, unsure, waiting, previews, former, left } = holders;
  return [others, quiet, unsure, waiting, previews, former, left].every(
    (people) => people.length === 0,
  );
}

/** What a sentence about copies is about. */
export type SharedItem = "photo" | "video";

/** "Ben has the full photo." / "Ben and Cy have the full photo."; "" for no names. */
export function hasFullPhoto(names: readonly string[]): string {
  if (names.length === 0) return "";
  const list = nameList(names);
  const n = names.length;
  return copy("full_photo.names_have", { list, n });
}

/** "The photo no longer shows for Ben."; "" for no names. */
export function previewOnly(names: readonly string[]): string {
  if (names.length === 0) return "";
  const list = nameList(names);
  return copy("full_photo.names_preview", { list });
}

/** "Cy doesn't have the full photo." / "Cy and Dan don't have the full photo."; "" for no names. */
export function lacksFullPhoto(names: readonly string[]): string {
  if (names.length === 0) return "";
  const list = nameList(names);
  const n = names.length;
  return copy("full_photo.names_lack", { list, n });
}

/** "Ben was removed and keeps a copy on their phone."; "" unless exactly one removed person. */
function removedKeeps(names: readonly string[]): string {
  return names.length === 1 ? copy("full_photo.name_removed_keeps", { name: names[0] }) : "";
}

interface DeleteDetailOptions {
  /** The person added it, and a computer of theirs has it. */
  isOnOwnComputer: boolean;
}

function computerKeeps(options?: DeleteDetailOptions): string {
  return options?.isOnOwnComputer ? copy("lightbox.your_computer_keeps_it") : "";
}

/** The delete dialog's text for a photo: it leaves everyone's album, who was removed but keeps a copy, and who has no full photo. */
export function deleteDetail(h: PhotoHolders | undefined, options?: DeleteDetailOptions): string {
  const gone = copy("lightbox.it_will_be_gone_from");
  const live = h?.kind === "inAlbum" ? h : undefined;
  const lack = (live?.waiting ?? []).map((m) => m.name);
  const back = copy("lightbox.deleting_can_t_take_back");
  const kept = [removedKeeps(live?.former ?? []), computerKeeps(options)];
  return [gone, ...kept, lacksFullPhoto(lack), back].filter((x) => x !== "").join(" ");
}

/** The delete dialog's text for a video: what goes from this phone, and who was removed but keeps a copy. */
export function videoDeleteDetail(
  video: Pick<Photo, "holders" | "mine">,
  options?: DeleteDetailOptions,
): string {
  const live = video.holders?.kind === "inAlbum" ? video.holders : undefined;
  const kept = removedKeeps(live?.former ?? []);
  const back = copy("lightbox.deleting_can_t_take_back");
  const sentences = [videoGone(video), kept, computerKeeps(options), back].filter(
    (sentence) => sentence !== "",
  );
  return sentences.join(" ");
}

function videoGone(video: Pick<Photo, "holders" | "mine">): string {
  if (video.mine) return copy("lightbox.video_gone_mine");
  return video.holders?.here
    ? copy("lightbox.video_gone_here")
    : copy("lightbox.it_will_be_gone_from");
}

/** The toast after a delete: which photo, who has the full photo, who does not, and who finds out when connected. Who had a video says nothing about what was deleted, so a video's toast leaves it out. Reads only the photo's own people. */
export function deletedMessage(
  name: string,
  holders: PhotoHolders | undefined,
  friends: Readonly<Record<string, string>>,
  now: number,
  item: SharedItem = "photo",
): string {
  const named = (m: HolderMember) => shownName(m, friends);
  const live = holders?.kind === "inAlbum" ? holders : undefined;
  const have = [...(live?.others ?? []), ...(live?.quiet ?? [])].map(named);
  const preview = (live?.previews ?? []).map(named);
  const lack = (live?.waiting ?? []).map(named);
  const later = [...(live?.others ?? []), ...(live?.quiet ?? []), ...(live?.previews ?? [])]
    .filter((m) => presenceOf(m, { now }) !== "connected")
    .map(named);
  const who =
    item === "video" ? [] : [hasFullPhoto(have), previewOnly(preview), lacksFullPhoto(lack)];
  return [
    copy("lightbox.deleted", { name }),
    ...who,
    later.length > 0 ? copy("lightbox.will_see_it_when_connected", { list: nameList(later) }) : "",
  ]
    .filter((x) => x !== "")
    .join(" ");
}

/** The people whose phones have the photo or video, quiet ones too. A photo's preview counts, for it shows the photo; a video's is only its still picture. */
function phonesWith(photo: Pick<Photo, "video">, holders: InAlbumHolders): PhotoMember[] {
  const full = [...holders.others, ...holders.quiet];
  return photo.video === undefined ? [...full, ...holders.previews] : full;
}

/** The people whose phones have the whole of it. Of an original a grid picture is not enough: nobody can get the photo from it. */
function phonesToGetItFrom(
  photo: Pick<Photo, "video" | "original">,
  holders: InAlbumHolders,
): PhotoMember[] {
  return photo.original === undefined
    ? phonesWith(photo, holders)
    : [...holders.others, ...holders.quiet];
}

/** Who holds the photos and videos this phone added: other people's keys (see `phonesWith`), and what no other phone has. Unknown when any photo's list is not known yet. */
export type LeaverHolders =
  | { kind: "unknown" }
  | { kind: "known"; keys: ReadonlySet<string>; sole: readonly Photo[] };

export function leaverHolders(mine: readonly Photo[]): LeaverHolders {
  const keys = new Set<string>();
  const sole: Photo[] = [];
  for (const p of mine) {
    const h = p.holders;
    if (h?.kind !== "inAlbum") return { kind: "unknown" };
    const phones = phonesWith(p, h);
    for (const phone of phones) keys.add(phone.key);
    const keepers = phonesToGetItFrom(p, h);
    if (keepers.length + h.former.length + h.unsure.length === 0) sole.push(p);
  }
  return { kind: "known", keys, sole };
}

/** One that this phone never met may be gone for good. */
function wasSeen(holder: HolderMember): boolean {
  return holder.connected || holder.lastSeenAt !== undefined;
}

/** The originals that `key`'s phone may be the last to have, whoever added them. A phone that has not said, or was not seen for 30 days, is not counted on, as on Leave and in Settings › Storage. One whose holders are not known is left out. */
export function onlyOnPhone(photos: readonly Photo[], key: string): Photo[] {
  return photos.filter((p) => {
    const h = p.holders;
    if (p.original === undefined || h?.kind !== "inAlbum" || h.here) return false;
    if (![...h.others, ...h.quiet].some((holder) => holder.key === key)) return false;
    return !h.others.some((holder) => holder.key !== key && wasSeen(holder));
  });
}

/** The album photos someone else added that `key`'s phone has in full (others or quiet), as their phone last said: this phone's and other members'. An original they added themselves counts too, for they can have cleared it. A preview is not counted: it does not stay on a removed phone. Unknown while any photo's list is unknown, or `key` has not said for one. */
export type MemberKeeps = { kind: "unknown" } | { kind: "known"; photos: readonly Photo[] };

export function memberKeeps(photos: readonly Photo[], key: string): MemberKeeps {
  const kept: Photo[] = [];
  let unknown = false;
  for (const p of photos) {
    const h = p.holders;
    if (h?.kind !== "inAlbum") return { kind: "unknown" };
    if (p.member?.key === key && p.original === undefined) continue;
    const has = (ms: readonly PhotoMember[]) => ms.some((m) => m.key === key);
    if (has(h.others) || has(h.quiet)) {
      kept.push(p);
    } else if (!has(h.previews) && !has(h.waiting)) unknown = true;
  }
  return unknown ? { kind: "unknown" } : { kind: "known", photos: kept };
}
