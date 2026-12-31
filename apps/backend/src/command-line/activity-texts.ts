/** What `justus status` says of what this computer did. The same facts as its window: docs/voice.md. */
import type { ActivityItem, ComputerActivity } from "@justus/core";
import { dayOf } from "./command-texts";

/** "Ada", "Ada and Ben", "Ada, Ben and Cleo"; the names joined with commas and "and". */
function namesText(names: readonly string[]): string {
  const head = names.slice(0, -1);
  const last = names.at(-1) ?? "";
  if (head.length === 0) return last;
  const headText = head.join(", ");
  return `${headText} and ${last}`;
}

/** "Ada", "Ada and Ben", "Ada, Ben and 2 others", "somebody", "3 people". At most three names; the rest are others. */
export function peopleText(sent: ComputerActivity["sent"]): string {
  const shown = sent.people.slice(0, 3);
  const rest = sent.people.length - shown.length + sent.others;
  if (shown.length === 0) {
    if (rest <= 1) return "somebody";
    return `${rest} people`;
  }
  if (rest === 0) return namesText(shown);
  const others = rest === 1 ? "1 other" : `${rest} others`;
  const named = shown.join(", ");
  return `${named} and ${others}`;
}

/** As the app writes sizes (`videoSize` in apps/web/src/utils/video-words.ts): "0.1 MB" at least, "3.4 MB", "45 MB", "212.3 GB". */
export function sizeText(bytes: number): string {
  const megabytes = bytes / 1_000_000;
  if (megabytes < 9.95) {
    const tenths = Math.max(1, Math.round(megabytes * 10));
    const whole = Math.floor(tenths / 10);
    const decimal = tenths % 10;
    return `${whole}.${decimal} MB`;
  }
  const rounded = Math.round(megabytes);
  if (rounded < 1000) return `${rounded} MB`;
  const gigabytes = (bytes / 1_000_000_000).toFixed(1);
  return `${gigabytes} GB`;
}

interface LinesOptions {
  /** What the person calls themselves; "" unknown. */
  owner: string;
  now: number;
}

/** The lines after those of `statusLines`. A total of 0 has none. */
export function activityLines(activity: ComputerActivity, options: LinesOptions): string[] {
  const lines: string[] = [];
  if (activity.freeBytes !== undefined) {
    const free = sizeText(activity.freeBytes);
    lines.push(`${free} free.`);
  }
  const { saved, sent, asked } = activity;
  const isNothing = saved === 0 && sent.bytes === 0 && asked === 0;
  if (isNothing) return lines;
  let heading = "In the last 30 days:";
  if (activity.since !== undefined) {
    const day = dayOf(activity.since);
    heading = `Since ${day}:`;
  }
  lines.push(heading);
  if (saved > 0) {
    const photos = photosText(saved);
    lines.push(`  Saved ${photos}.`);
  }
  if (sent.bytes > 0) {
    const size = sizeText(sent.bytes);
    const people = peopleText(sent);
    lines.push(`  Sent ${size} to ${people}.`);
  }
  if (asked > 0) {
    const count = asked === 1 ? "1 person" : `${asked} people`;
    const phone = phoneText(options.owner);
    lines.push(`  ${count} wanted to join while ${phone} wasn't connected.`);
  }
  if (activity.latest.length > 0) {
    lines.push("Latest:");
    for (const latestItem of activity.latest) {
      const ago = agoText(latestItem.at, { now: options.now });
      const text = itemText(latestItem);
      lines.push(`  ${ago}: ${text}`);
    }
  }
  return lines;
}

interface AgoOptions {
  now: number;
}

/** "just now", "5 min ago", "2 hr ago", "3 days ago", "1 day ago". */
function agoText(at: number, options: AgoOptions): string {
  const minutes = Math.floor(Math.max(0, options.now - at) / 60_000);
  if (minutes === 0) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "1 day ago";
  return `${days} days ago`;
}

function phoneText(owner: string): string {
  if (owner === "") return "the phone";
  return `${owner}'s phone`;
}

function photosText(count: number): string {
  if (count === 1) return "1 photo or video";
  return `${count} photos and videos`;
}

/** The text of one latest item, without its time. */
function itemText(item: ActivityItem): string {
  const album = item.album ? ` of ${item.album}` : "";
  if (item.kind === "saved") {
    const photos = photosText(item.count);
    return `saved ${photos}${album}.`;
  }
  if (item.kind === "sent") {
    const size = sizeText(item.bytes);
    const who = item.person ? item.person : "somebody";
    return `sent ${size}${album} to ${who}.`;
  }
  const who = item.person ? item.person : "Somebody";
  const target = item.album ? item.album : "an album";
  return `${who} wanted to join ${target}.`;
}

/** For `--json`: what `status` does not say elsewhere, with ISO times. */
export function activityFacts(activity: ComputerActivity): object {
  const since = activity.since === undefined ? undefined : new Date(activity.since).toISOString();
  const latest = activity.latest.map((latestItem) => ({
    ...latestItem,
    at: new Date(latestItem.at).toISOString(),
  }));
  return {
    since,
    photosHere: activity.photos,
    saved: activity.saved,
    sentBytes: activity.sent.bytes,
    sentTo: activity.sent.people,
    sentToOthers: activity.sent.others,
    joinRequests: activity.asked,
    latest,
  };
}
