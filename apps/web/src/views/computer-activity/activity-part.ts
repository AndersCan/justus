import { thisMachine } from "../this-device";
import type { ActivityItem, ComputerActivity } from "@justus/core";
import { presenceDot } from "#design/components/presence-dot.ts";
import { watch } from "@mantaq/lit";
import { html, nothing, type TemplateResult } from "lit-html";
import { copy, t } from "../../copy/copy";
import { ownComputersActor } from "../../machines/own-computer/own-computers";
import { nameList } from "../../utils/people";
import { clockTime, formatFullDate } from "../../utils/time";
import { videoSize } from "../../utils/video-words";
import type { ComputerOwner } from "../own-computers/computer-code-part";

/** "Ada, Ben and Cleo", "Ada, Ben and 2 others"; who has no name here is only counted. */
export function sentToText(sent: ComputerActivity["sent"]): string {
  const { people, others } = sent;
  if (people.length === 0) {
    if (others > 1) {
      return copy("computer_activity.people", { n: others });
    }
    return copy("computer_activity.somebody");
  }
  if (people.length <= 3 && others === 0) {
    return nameList(people);
  }
  const shown = people.slice(0, 2);
  const rest = people.length - shown.length + others;
  return copy("computer_activity.names_and_others", { names: shown.join(", "), n: rest });
}

interface WhenOptions {
  now: number;
}

/** "Today, 14:20", "Yesterday, 21:47", "28 Dec, 9:02", by this computer's clock. */
export function whenText(at: number, options: WhenOptions): string {
  const { now } = options;
  const when = new Date(at);
  const time = clockTime(at);
  if (when.toDateString() === new Date(now).toDateString()) {
    return copy("computer_activity.today_at", { time });
  }
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (when.toDateString() === yesterday.toDateString()) {
    return copy("computer_activity.yesterday_at", { time });
  }
  const date = when.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  return copy("computer_activity.day_at", { date, time });
}

/** What was done, in one sentence. */
export function itemText(item: ActivityItem): TemplateResult {
  const { album } = item;
  if (item.kind === "saved") {
    if (album === undefined) {
      return t("computer_activity.saved_item", { n: item.count });
    }
    return t("computer_activity.saved_from", { n: item.count, album });
  }
  if (item.kind === "sent") {
    const people = item.person ?? copy("computer_activity.somebody");
    const size = videoSize(item.bytes);
    if (album === undefined) {
      return t("computer_activity.sent_item", { size, people });
    }
    return t("computer_activity.sent_from", { size, album, people });
  }
  const { person } = item;
  if (person === undefined) {
    if (album === undefined) {
      return t("computer_activity.somebody_asked_item");
    }
    return t("computer_activity.somebody_asked_album", { album });
  }
  if (album === undefined) {
    return t("computer_activity.asked_item", { name: person });
  }
  return t("computer_activity.asked_album", { name: person, album });
}

interface PhoneLineOptions {
  /** "" unknown. */
  name: string;
}

function phoneWords(isConnected: boolean, options: PhoneLineOptions): string {
  const { name } = options;
  if (name === "") {
    return isConnected
      ? copy("computer_activity.the_phone_connected")
      : copy("computer_activity.the_phone_not_connected");
  }
  return isConnected
    ? copy("computer_activity.phone_connected", { name })
    : copy("computer_activity.phone_not_connected", { name });
}

function phoneLine(isConnected: boolean, options: PhoneLineOptions): TemplateResult {
  const words = phoneWords(isConnected, options);
  const dot = presenceDot({
    tone: isConnected ? "success" : "warning",
    label: words,
    size: "md",
    class: "shrink-0",
  });
  // Not a warning: a phone that is away is when this computer is of use.
  return html`<p class="flex items-center gap-2 py-2 text-sm font-medium text-fg">
    <span aria-hidden="true">${dot}</span>
    <span class="min-w-0 [overflow-wrap:anywhere]">${words}</span>
  </p>`;
}

interface RowOptions {
  value: string;
}

function row(label: TemplateResult, options: RowOptions): TemplateResult {
  return html`<div class="flex items-start justify-between gap-3 py-2 text-sm text-fg">
    <dt class="min-w-0 [overflow-wrap:anywhere]">${label}</dt>
    <dd class="shrink-0 font-medium tabular-nums">${options.value}</dd>
  </div>`;
}

interface ActivityOptions {
  /** How many photos are here stands above it already, and moves on. */
  hidesPhotos?: boolean;
}

function rowsNow(activity: ComputerActivity, options: ActivityOptions): TemplateResult[] {
  const { freeBytes } = activity;
  const photos = options.hidesPhotos ? undefined : activity.photos;
  return [
    ...(photos === undefined
      ? []
      : [
          row(t("computer_activity.photos_here", { here: thisMachine() }), {
            value: String(photos),
          }),
        ]),
    ...(freeBytes === undefined
      ? []
      : [row(t("computer_activity.free_space"), { value: videoSize(freeBytes) })]),
  ];
}

/** A total of 0 has no row. */
function totalRows(
  activity: ComputerActivity,
  options: PhoneLineOptions & ActivityOptions,
): TemplateResult[] {
  const { sent, asked } = activity;
  const { name, hidesPhotos } = options;
  const saved = hidesPhotos ? 0 : activity.saved;
  const sentTo = t("computer_activity.sent_to", { people: sentToText(sent) });
  const askedLabel =
    name === "" ? t("computer_activity.asked_the_phone") : t("computer_activity.asked", { name });
  return [
    ...(saved === 0 ? [] : [row(t("computer_activity.saved"), { value: String(saved) })]),
    ...(sent.bytes === 0 ? [] : [row(sentTo, { value: videoSize(sent.bytes) })]),
    ...(asked === 0 ? [] : [row(askedLabel, { value: String(asked) })]),
  ];
}

interface RowListOptions {
  heading?: TemplateResult;
}

function rowList(rows: readonly TemplateResult[], options: RowListOptions = {}): TemplateResult {
  const { heading } = options;
  if (rows.length === 0) return html``;
  const title = heading
    ? html`<h2 class="text-base font-semibold text-fg">${heading}</h2>`
    : nothing;
  return html`<div>
    ${title}
    <dl class="divide-y divide-line">${rows}</dl>
  </div>`;
}

function latestRow(done: ActivityItem): TemplateResult {
  const when = whenText(done.at, { now: Date.now() });
  return html`<li class="py-2">
    <p class="text-xs text-muted">${when}</p>
    <p class="text-sm text-fg [overflow-wrap:anywhere]">${itemText(done)}</p>
  </li>`;
}

function latestList(latest: readonly ActivityItem[]): TemplateResult {
  if (latest.length === 0) return html``;
  const rows = latest.map((done) => latestRow(done));
  return html`<div>
    <h2 class="text-base font-semibold text-fg">${t("computer_activity.latest")}</h2>
    <ul class="divide-y divide-line">
      ${rows}
    </ul>
  </div>`;
}

interface ActivityListOptions extends ActivityOptions {
  owner: ComputerOwner;
}

/** How it stands now, the totals of the last 30 days, and the latest things. */
export function activityList(
  activity: ComputerActivity,
  options: ActivityListOptions,
): TemplateResult {
  const { owner } = options;
  const { isPhoneConnected, since, latest } = activity;
  const { name } = owner;
  // It cannot say what it did before it began to count.
  const heading =
    since === undefined
      ? t("computer_activity.last_30_days")
      : t("computer_activity.since", { date: formatFullDate(since) });
  return html`<section class="space-y-4" data-computer-activity>
    <div class="space-y-1">
      ${phoneLine(isPhoneConnected, { name })} ${rowList(rowsNow(activity, options))}
    </div>
    ${rowList(totalRows(activity, { ...options, name }), { heading })} ${latestList(latest)}
  </section>`;
}

/** On somebody's computer: what it did for them; nothing until that was read. */
export function activityPart(owner: ComputerOwner, options: ActivityOptions = {}): TemplateResult {
  const part = watch(ownComputersActor, ({ context }) => {
    const { activity } = context;
    return activity === undefined ? nothing : activityList(activity, { ...options, owner });
  });
  return html`${part}`;
}
