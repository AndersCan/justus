/** What the `justus` command says. The same words as the app: docs/voice.md. */
import type { ComputersSummary } from "@justus/core";
import type { SavedAlbum, SavedAlbums } from "./saved-albums";

type Owner = NonNullable<ComputersSummary["owner"]>;

const NEEDS_SCREEN =
  "To get the albums on a new phone or to start over, open Justus here. That needs a screen.";

export interface StatusFacts {
  version: string;
  hasWindow: boolean;
  summary: ComputersSummary;
  saved: SavedAlbums;
  /** How the person typed the program. */
  program: string;
}

export interface SavedTotals {
  photos: number;
  /** Of the albums that were read. */
  left: number;
  /** Albums of the phone whose photos this computer does not know yet. */
  unread: number;
  isFull: boolean;
}

function photosText(count: number): string {
  return count === 1 ? "1 photo" : `${count} photos`;
}

function albumsText(count: number): string {
  return count === 1 ? "1 album" : `${count} albums`;
}

export function totalsOf(albums: readonly SavedAlbum[]): SavedTotals {
  const totals: SavedTotals = { photos: 0, left: 0, unread: 0, isFull: false };
  for (const { photos, left, isFull } of albums) {
    totals.photos += photos;
    if (left === "unread") totals.unread += 1;
    else totals.left += left ?? 0;
    totals.isFull ||= isFull;
  }
  return totals;
}

/** Whose computer this is, or that they removed it. */
export function ownerLine(owner: Owner): string {
  const { name, isShutOut } = owner;
  if (isShutOut) {
    const who = name === "" ? "The phone that added this computer" : name;
    return `${who} removed this computer. It keeps what it has saved and gets nothing new.`;
  }
  return name === ""
    ? "This computer saves every album on the phone that added it."
    : `This is ${name}'s computer. It saves every album ${name} is in.`;
}

type ConnectionOptions = Pick<SavedAlbums, "isPersonConnected">;

function connectionLine(owner: Owner, options: ConnectionOptions): string {
  const phone = owner.name === "" ? "The phone" : `${owner.name}'s phone`;
  return options.isPersonConnected ? `${phone} is connected.` : `${phone} isn't connected.`;
}

function leftLines(totals: SavedTotals, options: ConnectionOptions): string[] {
  const { left, unread } = totals;
  const lines: string[] = [];
  if (left > 0) lines.push(`${photosText(left)} left to save.`);
  if (unread > 0) lines.push(`${albumsText(unread)} left to save.`);
  if (lines.length > 0) return lines;
  // A phone that is away can have photos this computer has not heard of.
  return [options.isPersonConnected ? "Has everything." : "Had everything when last connected."];
}

export function statusLines(facts: StatusFacts): string[] {
  const { version, hasWindow, summary, saved, program } = facts;
  const { owner, deletedPhotos = 0 } = summary;
  const totals = totalsOf(saved.albums);
  const running = `Justus ${version} is running`;
  const lines = [hasWindow ? `${running}.` : `${running} without a window.`];
  if (owner === undefined)
    lines.push(`No phone has added this computer. To add it: ${program} pair`);
  else lines.push(ownerLine(owner));
  if (owner?.willStartOver)
    lines.push("The next time Justus starts, it deletes everything it saved here.");
  const isSaving = owner !== undefined && !owner.isShutOut;
  if (isSaving) lines.push(connectionLine(owner, saved));
  const albums = albumsText(saved.albums.length);
  const photos = photosText(totals.photos);
  lines.push(saved.albums.length === 0 ? "No albums yet." : `${albums}, ${photos}.`);
  if (isSaving && saved.albums.length > 0) lines.push(...leftLines(totals, saved));
  if (totals.isFull) lines.push("This computer is full. Free up space to save the rest.");
  if (deletedPhotos > 0) {
    const deleted = deletedPhotos === 1 ? "1 deleted photo" : `${deletedPhotos} deleted photos`;
    lines.push(`${deleted}, each kept here for 30 days after it was deleted.`);
  }
  if (isSaving && !hasWindow) lines.push(NEEDS_SCREEN);
  return lines;
}

/** The day an album goes, as `2027-01-27`: the same for everybody who reads it. */
export function dayOf(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

interface AlbumLineOptions {
  /** The person removed this computer: it saves nothing more. */
  isShutOut: boolean;
}

function albumState(album: SavedAlbum, options: AlbumLineOptions): string {
  const { left, endsAt, isFull } = album;
  if (endsAt !== undefined) {
    const day = dayOf(endsAt);
    return `kept until ${day}`;
  }
  if (left === undefined) return "";
  if (left === 0) return "has everything";
  if (options.isShutOut) return left === "unread" ? "not saved" : `${left} not saved`;
  if (left === "unread") return "album left to save";
  return isFull ? `${left} left to save, computer is full` : `${left} left to save`;
}

export function albumLines(albums: readonly SavedAlbum[], options: AlbumLineOptions): string[] {
  if (albums.length === 0) return ["No albums yet."];
  const nameWidth = Math.max(...albums.map(({ name }) => Array.from(name).length));
  // How many photos an unread album has is not known.
  const counts = albums.map(({ photos, left }) => (left === "unread" ? "" : photosText(photos)));
  const countWidth = Math.max(...counts.map((count) => count.length));
  return albums.map((album, index) => {
    const name = album.name + " ".repeat(nameWidth - Array.from(album.name).length);
    const count = counts[index].padStart(countWidth);
    const state = albumState(album, options);
    return `${name}  ${count}  ${state}`.trimEnd();
  });
}
