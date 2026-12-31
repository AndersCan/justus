import type {
  HolderMember,
  InAlbumHolders,
  Photo,
  PhotoHolders,
  PhotoMember,
  QuietHolder,
} from "@justus/core";

import { copy } from "../copy/copy";
import { type AlbumOnComputer, photoOnComputer } from "../machines/own-computer/album-on-computer";
import { nameList, shownName } from "./people";
import { type PresenceClock, presenceOf } from "./presence";
import { formatDay } from "./time";

interface HoldersNoteOptions {
  /** The person has a computer of their own. */
  hasComputer?: boolean;
  /** How those computers stand with the album, furthest first. */
  onComputers?: readonly AlbumOnComputer[];
}

type NotePhoto = Pick<Photo, "holders" | "video" | "mine" | "driveVersion">;

/** The names of the computers that have the photo now. */
function computersWithPhoto(photo: NotePhoto, options: Required<HoldersNoteOptions>): string[] {
  return options.onComputers.flatMap((state) =>
    photoOnComputer(photo, state) === "has" ? [state.computer.name] : [],
  );
}

/** How the photo stands on the first computer that says so; undefined when none does. */
function notOnComputerNow(photo: NotePhoto, options: Required<HoldersNoteOptions>) {
  for (const state of options.onComputers) {
    const { name } = state.computer;
    if (state.kind === "needsUpdate") return copy("holders.computer_needs_update", { name });
    const stands = photoOnComputer(photo, state);
    if (stands === "had") return copy("holders.computer_had_it", { name });
    if (stands === "notYet") return copy("holders.not_on_computer_yet", { name });
  }
  return undefined;
}

/** Only one person has it: their phone, and the computers that have it. */
function onlyYoursNote(photo: NotePhoto, options: Required<HoldersNoteOptions>): string {
  const { hasComputer } = options;
  const having = computersWithPhoto(photo, options);
  if (having.length > 0) {
    return copy("holders.on_all", { list: nameList([copy("holders.your_phone"), ...having]) });
  }
  const line = notOnComputerNow(photo, options);
  if (line !== undefined) return line;
  // "Only on your phone" would be false once a computer of theirs can have it.
  return hasComputer ? copy("holders.on_your_phone_removed") : copy("holders.only_on_your_phone");
}

/** Over the list of people who have it too: the computers that have it. */
function computersNote(
  photo: NotePhoto,
  options: Required<HoldersNoteOptions>,
): string | undefined {
  const having = computersWithPhoto(photo, options);
  return having.length > 0 ? copy("holders.on_all", { list: nameList(having) }) : undefined;
}

/** What the sheet says over its lists where they can't: nobody is known yet, only this person has it, how their computer stands, or how a video gets to the others. */
export function holdersNote(
  photo: NotePhoto,
  options: HoldersNoteOptions = {},
): string | undefined {
  const { holders, video } = photo;
  const { hasComputer = false, onComputers = [] } = options;
  if (holders === undefined) {
    return video === undefined
      ? copy("holders.can_t_tell_who_has")
      : copy("holders.can_t_tell_who_has_video");
  }
  if (isOnlyYours(holders)) return onlyYoursNote(photo, { hasComputer, onComputers });
  if (hasComputer) return computersNote(photo, { hasComputer, onComputers });
  const saysOnlyHere = video !== undefined && isOnlyHere(holders);
  return saysOnlyHere ? copy("holders.video_only_here") : undefined;
}

/** Whether every phone in the album said what it has, there is another one, and only this one has the video. */
function isOnlyHere(holders: PhotoHolders): boolean {
  if (holders.kind === "removed") return false;
  const known = holders.others.length + holders.quiet.length + holders.former.length;
  const isSaid = known + holders.unsure.length === 0;
  return holders.here && isSaid && holders.waiting.length + holders.previews.length > 0;
}

/** Whose phones have a video this phone does not have, and whose had it last. The row wraps, so names are not cut to a length. */
export function videoElsewhere(holders: PhotoHolders, clock: PresenceClock): string {
  if (holders.kind === "removed") return copy("holders.not_on_this_phone");
  const line = whereVideoIs(holders);
  if (holders.quiet.length === 0) return line;
  const lastHad = holders.quiet.map(({ name, lastSeenAt }) => {
    const when = formatDay(lastSeenAt, clock.now);
    return copy("holders.quiet_one_when", { name: `${name}'s`, when });
  });
  return copy("holders.line_and_quiet", { line, quiet: lastHad.join(", ") });
}

function whereVideoIs(holders: InAlbumHolders): string {
  const { others, former } = holders;
  const count = others.length + former.length;
  if (count === 0) return copy("holders.video_comes_when_played");
  const isNamed = former.length === 0 && count <= 3;
  const names = isNamed ? nameList(others.map(({ name }) => `${name}'s`)) : String(count);
  return copy("holders.video_on_names", { names, n: count });
}

/** Whether a photo goes from this phone to somebody's who doesn't have it: now, or once the two are connected. */
export function sendingWords(waiting: HolderMember, clock: PresenceClock): string {
  return presenceOf(waiting, clock) === "connected"
    ? copy("holders.on_its_way")
    : copy("holders.not_connected");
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
  /** The person added it and has a computer of their own. */
  canBeOnComputer: boolean;
}

function computerKeeps(options?: DeleteDetailOptions): string {
  return options?.canBeOnComputer ? copy("lightbox.your_computer_keeps_it") : "";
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

/** The toast after a delete: what was deleted, and who finds out when connected. */
export function deletedMessage(
  name: string,
  holders: PhotoHolders | undefined,
  friends: Readonly<Record<string, string>>,
  now: number,
): string {
  const live = holders?.kind === "inAlbum" ? holders : undefined;
  const later = [...(live?.others ?? []), ...(live?.quiet ?? []), ...(live?.previews ?? [])]
    .filter((m) => presenceOf(m, { now }) !== "connected")
    .map((m) => shownName(m, friends));
  const deleted = copy("lightbox.deleted", { name });
  if (later.length === 0) return deleted;
  return `${deleted} ${copy("lightbox.will_see_it_when_connected", { list: nameList(later) })}`;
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

const DAY_MS = 24 * 60 * 60 * 1000;
/** As the phone counts originals on Leave. */
const SEEN_LATELY_MS = 30 * DAY_MS;

interface LastCopiesOptions {
  /** This phone's clock (ms epoch). */
  now: number;
}

/** Further ahead than a day, the time was noted under a clock that was wrong: the phone does not count it either. */
function wasSeenLately(holder: HolderMember, options: LastCopiesOptions): boolean {
  if (holder.connected) return true;
  if (holder.lastSeenAt === undefined) return false;
  const ago = options.now - holder.lastSeenAt;
  return ago >= -DAY_MS && ago < SEEN_LATELY_MS;
}

/** The photos and videos that no other person's phone seen in the last 30 days has, whoever added them and whether or not they are on this phone. One whose holders are not known is left out. */
export function onNoOtherPhone(photos: readonly Photo[], options: LastCopiesOptions): Photo[] {
  return photos.filter(({ holders }) => {
    if (holders?.kind !== "inAlbum") return false;
    return ![...holders.others, ...holders.quiet].some((each) => wasSeenLately(each, options));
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
