import { watch } from "@mantaq/lit";
import { html, nothing } from "lit-html";
import { listRow } from "#design/components/list-row.ts";
import { presenceDot } from "#design/components/presence-dot.ts";
import { copy, t } from "../copy/copy";
import { foldersActor } from "../machines/folders-machine";
import { friendsActor } from "../machines/friends-machine";
import { galleryActor } from "../machines/gallery-machine";
import { savesNow } from "../machines/own-computer/album-on-computer";
import { presenceClockActor } from "../machines/presence-clock-machine";
import { pathFor } from "../machines/router-machine";
import { presenceWords } from "../utils/people";
import { presenceOf, type PresenceClock } from "../utils/presence";
import { homeComputers, type HomeComputer } from "../utils/home-computers";
import type { ComputerProgress, ComputersSummary, OwnComputer, Photo } from "@justus/core";
import {
  addComputer,
  ownComputers,
  ownComputersActor,
} from "../machines/own-computer/own-computers";
import { activityPart } from "./computer-activity/activity-part";
import { settingsLink } from "./back-links";
import {
  computerCodePart,
  type ComputerOwner,
  ownerPart,
  startOverPart,
} from "./own-computers/computer-code-part";
import { newPhoneCodePart } from "./own-computers/new-phone-code-part";
import { deletedPhotosPart } from "./own-computers/deleted-photos-part";
import { namedProgress, progressWords } from "./own-computers/progress-words";
import { personBadge } from "./person-badge";

/** "Connected" or "Not connected": the one state word for a home computer. */
export function computerStatusWords(computer: HomeComputer, clock: PresenceClock): string {
  return presenceOf(computer, clock) === "connected"
    ? copy("home_computers.connected")
    : copy("home_computers.unreachable");
}

/** When an unreachable computer was last seen; nothing for one never seen, as "not connected yet" says no more. */
function lastSeenWords(computer: HomeComputer, clock: PresenceClock): string | undefined {
  return presenceOf(computer, clock) === "off" ? presenceWords(computer, clock) : undefined;
}

interface ComputerNameOptions {
  /** The people this phone saved as friends: identity to name. */
  names: Readonly<Record<string, string>>;
}

/** The name this phone saved for it, or else its name in the album. */
export function computerName(computer: HomeComputer, options: ComputerNameOptions): string {
  return options.names[computer.identity] || computer.name || copy("people.unknown_device");
}

interface ComputerRowOptions extends ComputerNameOptions {
  clock: PresenceClock;
}

function computerRow(computer: HomeComputer, options: ComputerRowOptions) {
  const { names, clock } = options;
  const name = computerName(computer, { names });
  const kind = presenceOf(computer, clock);
  const isConnected = kind === "connected";
  const words = computerStatusWords(computer, clock);
  const lastSeen = lastSeenWords(computer, clock);
  const statusColor = isConnected ? "text-muted" : "text-warn-fg";
  const dot = presenceDot({
    tone: isConnected ? "success" : "warning",
    label: words,
    size: "md",
    class: "shrink-0",
  });
  return html`<li class="flex items-center gap-3 py-3">
    ${personBadge({ name, identity: computer.identity })}
    <div class="min-w-0 flex-1">
      <p class="break-words text-sm font-medium text-fg">${name}</p>
      <p class="flex items-center gap-1.5 text-xs ${statusColor}">
        <span aria-hidden="true">${dot}</span>
        <span>${words}</span>
      </p>
      ${lastSeen ? html`<p class="text-xs text-muted">${lastSeen}</p>` : nothing}
    </div>
  </li>`;
}

/** The status and, when unreachable, since when. */
function statusLine(computer: HomeComputer, clock: PresenceClock): string {
  const words = computerStatusWords(computer, clock);
  const lastSeen = lastSeenWords(computer, clock);
  return lastSeen ? `${words} · ${lastSeen}` : words;
}

/** The computers that take requests in an album, without the person's own: those are listed on their own. */
function otherComputers(folders: Folders, summary: ComputersSummary | undefined): HomeComputer[] {
  const own = new Set(summary?.computers.map(({ identity }) => identity.toLowerCase()));
  const all = homeComputers([...folders.folders, ...folders.archived]);
  return all.filter(({ identity }) => !own.has(identity.toLowerCase()));
}

type Folders = ReturnType<typeof foldersActor.snapshot>["context"];

function isConnectedWords(computer: OwnComputer): string {
  return computer.isOnline ? copy("home_computers.connected") : copy("home_computers.unreachable");
}

interface PhotosOptions {
  /** The photos of every album: a computer that is off knows nothing of new ones. Undefined until they are listed. */
  photos: readonly Photo[] | undefined;
}

/** What is left to save there. Undefined while "everything" could be said too soon. */
function savesOf(computer: OwnComputer, options: PhotosOptions): ComputerProgress | undefined {
  const { photos } = options;
  if (photos !== undefined) return savesNow(computer, { photos });
  const { saves } = computer;
  return saves && saves.photosLeft + saves.albumsLeft > 0 ? saves : undefined;
}

/** How far one of the person's computers is, and whether this phone reaches it: first what is wrong. */
function ownStatusLine(computer: OwnComputer, options: PhotosOptions): string {
  const words = isConnectedWords(computer);
  const progress = namedProgress({ ...computer, saves: savesOf(computer, options) });
  if (progress === undefined) return words;
  return computer.isOnline ? `${progress} · ${words}` : `${words} · ${progress}`;
}

interface OnlyLineOptions extends PhotosOptions {
  others: readonly HomeComputer[];
  clock: PresenceClock;
}

/** How the only computer stands; nothing when there are none, or several. */
function onlyLine(own: readonly OwnComputer[], options: OnlyLineOptions): string {
  const { others, clock, photos } = options;
  if (own.length + others.length !== 1) return "";
  if (own[0] !== undefined) return ownStatusLine(own[0], { photos });
  return others[0] === undefined ? "" : statusLine(others[0], clock);
}

/** The person whose computer this is, while it saves for them: not one they removed, or that starts over. */
function personHere(summary: ComputersSummary | undefined): ComputerOwner | undefined {
  const owner = summary?.owner;
  return owner?.isShutOut || owner?.willStartOver ? undefined : owner;
}

/** On somebody's computer, near the top of Settings: the page that says what this computer did. */
export function thisComputerRow() {
  return watch(ownComputersActor, ({ context: { summary } }) => {
    if (personHere(summary) === undefined) return nothing;
    return listRow({
      title: t("home_computers.title"),
      subtitle: t("computer_activity.what_it_did"),
      href: pathFor("computers"),
      chevron: true,
    });
  });
}

/** The row in Settings that opens the page. With one computer it says at once how that one stands. */
export function homeComputersRow() {
  return watch(foldersActor, ({ context }) =>
    watch(ownComputersActor, ({ context: { summary } }) =>
      watch(galleryActor, ({ context: { hasList, photos: listed } }) =>
        watch(presenceClockActor, ({ context: clock }) => {
          // `thisComputerRow` shows it higher up.
          if (personHere(summary) !== undefined) return nothing;
          const isOwned = summary?.owner !== undefined;
          const own = isOwned ? [] : (summary?.computers ?? []);
          const others = otherComputers(context, summary);
          const photos = hasList ? listed : undefined;
          return listRow({
            title: t("home_computers.title"),
            subtitle: onlyLine(own, { others, clock, photos }),
            href: pathFor("computers"),
            chevron: true,
          });
        }),
      ),
    ),
  );
}

function ownRow(computer: OwnComputer, options: PhotosOptions) {
  const { identity, name, isOnline } = computer;
  const saves = savesOf(computer, options);
  const words = isConnectedWords(computer);
  const statusColor = isOnline ? "text-muted" : "text-warn-fg";
  const isStuck = !isOnline && saves !== undefined && saves.photosLeft + saves.albumsLeft > 0;
  const progressColor = isStuck ? "text-warn-fg" : "text-muted";
  const progress =
    saves === undefined
      ? nothing
      : html`<span class="block text-xs ${progressColor}">${progressWords(saves, computer)}</span>`;
  const dot = presenceDot({
    tone: isOnline ? "success" : "warning",
    label: words,
    size: "md",
    class: "shrink-0",
  });
  const open = () => ownComputers.open(identity);
  return html`<li>
    <button
      class="flex w-full items-center gap-3 py-3 text-left"
      type="button"
      data-own-computer
      @click=${open}
    >
      ${personBadge({ name, identity })}
      <span class="min-w-0 flex-1">
        <span class="block break-words text-sm font-medium text-fg">${name}</span>
        <span class="flex items-center gap-1.5 text-xs ${statusColor}">
          <span aria-hidden="true">${dot}</span>
          <span>${words}</span>
        </span>
        ${progress}
      </span>
      <span class="text-muted" aria-hidden="true">›</span>
    </button>
  </li>`;
}

/** The computer this phone looks for, with the way to stop. */
function addingRow(summary: ComputersSummary | undefined) {
  const { adding } = summary ?? {};
  if (adding?.state !== "reaching") return nothing;
  const name = adding.name === "" ? copy("own_computers.the_computer") : adding.name;
  return html`<li class="flex items-center justify-between gap-3 py-3" data-adding-computer>
    <span class="min-w-0 flex-1 text-sm text-muted [overflow-wrap:anywhere]">
      ${t("own_computers.looking_for", { name })}
    </span>
    <button class="ui-btn-ghost" type="button" @click=${addComputer.stop}>
      ${t("own_computers.stop")}
    </button>
  </li>`;
}

interface PageOptions extends ComputerRowOptions, PhotosOptions {
  others: readonly HomeComputer[];
}

/** A computer that is nobody's shows its code; the phone it is for scans that. */
function canShowCode(summary: ComputersSummary | undefined): boolean {
  return summary?.isComputer === true && summary.computers.length === 0;
}

/** The computers, and the way to add one. */
function computerList(summary: ComputersSummary | undefined, options: PageOptions) {
  const { others } = options;
  const own = summary?.computers ?? [];
  const adding = addingRow(summary);
  const rows = html`<ul class="divide-y divide-line">
    ${own.map((computer) => ownRow(computer, options))} ${others.map((computer) => computerRow(computer, options))} ${adding}
  </ul>`;
  const isEmpty = own.length + others.length === 0 && adding === nothing;
  if (canShowCode(summary))
    return isEmpty ? computerCodePart() : html`${rows} ${computerCodePart()}`;
  const list = isEmpty ? html`<p class="text-sm text-muted">${t("home_computers.none")}</p>` : rows;
  // One at a time: the phone looks for one computer.
  if (adding !== nothing) return list;
  // The first one is what the page is for; after that it is an extra.
  const look = isEmpty ? "ui-btn-primary" : "ui-btn-ghost";
  return html`${list}
    <button class=${look} type="button" data-add-computer @click=${addComputer.open}>
      ${t("own_computers.add")}
    </button>`;
}

/** What the page shows on somebody's computer: whose it is. */
function pageBody(summary: ComputersSummary | undefined, options: PageOptions) {
  if (summary?.owner !== undefined) {
    const { owner } = summary;
    // A computer that was removed, or is about to be empty, has no albums to give.
    const isSaving = personHere(summary) !== undefined;
    const newPhone = isSaving ? newPhoneCodePart() : nothing;
    const did = isSaving ? activityPart(owner) : nothing;
    const startOver = owner.willStartOver ? nothing : startOverPart();
    return html`${ownerPart(owner)} ${did} ${newPhone} ${deletedPhotosPart()} ${startOver}`;
  }
  return computerList(summary, options);
}

/** Settings › Your computers: the person's own, which save every album, and those that take requests. */
export function homeComputersView() {
  return watch(foldersActor, ({ context }) =>
    watch(ownComputersActor, ({ context: { summary } }) =>
      watch(friendsActor, ({ context: { friends } }) =>
        watch(galleryActor, ({ context: { hasList, photos: listed } }) =>
          watch(presenceClockActor, ({ context: clock }) => {
            const others = otherComputers(context, summary);
            const photos = hasList ? listed : undefined;
            const body = pageBody(summary, { names: friends, clock, others, photos });
            return html`<div class="mx-auto max-w-2xl space-y-4">
              ${settingsLink()}
              <h1 class="text-2xl font-semibold tracking-tight text-fg">
                ${t("home_computers.title")}
              </h1>
              ${body}
            </div>`;
          }),
        ),
      ),
    ),
  );
}
