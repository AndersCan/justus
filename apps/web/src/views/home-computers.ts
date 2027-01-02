import { thisMachine } from "./this-device";
import { watch } from "@mantaq/lit";
import { html, nothing } from "lit-html";
import { listRow } from "#design/components/list-row.ts";
import { presenceDot } from "#design/components/presence-dot.ts";
import { copy, t } from "../copy/copy";
import { foldersActor } from "../machines/folders-machine";
import { friendsActor } from "../machines/friends-machine";
import { galleryActor } from "../machines/gallery-machine";
import { type PhotosOptions, savesOf, savingStage } from "../machines/computer-saving/saving-count";
import { needsUpdate } from "../machines/own-computer/album-on-computer";
import { presenceClockActor } from "../machines/presence-clock-machine";
import { pathFor } from "../machines/router-machine";
import { presenceWords } from "../utils/people";
import { presenceOf, type PresenceClock } from "../utils/presence";
import { homeComputers, type HomeComputer } from "../utils/home-computers";
import type { ComputerProgress, ComputerSaving, ComputersSummary, OwnComputer } from "@justus/core";
import {
  addComputer,
  addComputerActor,
  computerCodeActor,
  ownComputers,
  ownComputersActor,
} from "../machines/own-computer/own-computers";
import { activityPart } from "./computer-activity/activity-part";
import { settingsLink } from "./back-links";
import {
  computerCodePart,
  type ComputerOwner,
  ownerIds,
  ownerPart,
  phoneAsBackupPart,
  startOverPart,
} from "./own-computers/computer-code-part";
import { stepsOnComputer } from "./computer-saving/add-steps";
import { savingHint, savingPart } from "./computer-saving/saving-part";
import { isSending, sendingBar } from "./computer-saving/sending-bar";
import { albumsToSavePart } from "./own-computers/albums-to-save";
import { CHECK_ICON } from "./own-computers/album-on-computers";
import { newPhoneCodePart } from "./own-computers/new-phone-code-part";
import { deletedPhotosPart } from "./own-computers/deleted-photos-part";
import { namedProgress, progressWords } from "./own-computers/progress-words";
import { computerBadge } from "./badges/computer-badge";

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
    ${computerBadge()}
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

/** How far one of the person's computers is, and whether this phone reaches it: first what is wrong. */
function ownStatusLine(computer: OwnComputer, options: PhotosOptions): string {
  const words = isConnectedWords(computer);
  const saves = savesOf(computer, options);
  if (saves === undefined && needsUpdate(computer)) {
    const update = copy("own_computers.update_to_see", { name: computer.name });
    return `${words} · ${update}`;
  }
  const progress = namedProgress({ ...computer, saves });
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
      subtitle: t("computer_activity.what_it_did", { here: thisMachine() }),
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

function hasAll(saves: ComputerProgress): boolean {
  const { photosLeft, albumsLeft, notKept = 0, albumsOff = 0 } = saves;
  return photosLeft + albumsLeft + notKept + albumsOff === 0;
}

function ownRow(computer: OwnComputer, options: PhotosOptions) {
  const { identity, name, isOnline } = computer;
  const saves = savesOf(computer, options);
  const words = isConnectedWords(computer);
  const statusColor = isOnline ? "text-muted" : "text-warn-fg";
  const isStuck = !isOnline && saves !== undefined && saves.photosLeft + saves.albumsLeft > 0;
  const isDone = isOnline && saves !== undefined && hasAll(saves);
  const calm = isDone ? "text-ok-fg" : "text-muted";
  const progressColor = isStuck ? "text-warn-fg" : calm;
  const icon = isDone ? CHECK_ICON : nothing;
  const badge = computerBadge({ isPhone: computer.isPhone === true });
  const update = needsUpdate(computer)
    ? html`<span class="block text-xs text-muted">${t("own_computers.update_to_see", { name })}</span>`
    : nothing;
  const stand =
    saves === undefined
      ? update
      : html`<span class="flex items-center gap-1 text-xs ${progressColor}">
          ${icon}<span>${progressWords(saves, computer)}</span>
        </span>`;
  const saving = sendingBar(computer, options);
  // Beside the button, not in it: a screen reader says nothing of a bar in a button.
  const bar = saving && html`<div class="-mt-2 pb-3 pl-12 pr-5">${saving}</div>`;
  const progress = bar === undefined ? stand : nothing;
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
      ${badge}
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
    ${bar}
  </li>`;
}

/** The computer this phone looks for, with the way to stop. */
function addingRow(summary: ComputersSummary | undefined) {
  const { adding } = summary ?? {};
  if (adding?.state !== "reaching") return nothing;
  const name = adding.name === "" ? copy("own_computers.the_computer") : adding.name;
  const isFound = adding.isFound === true;
  const words = isFound
    ? t("own_computers.adding_name", { name })
    : t("own_computers.looking_for", { name });
  const stop = isFound ? t("own_computers.stop_adding") : t("own_computers.stop");
  return html`<li class="flex items-center justify-between gap-3 py-3" data-adding-computer>
    <span class="min-w-0 flex-1 text-sm text-muted [overflow-wrap:anywhere]">
      ${words}
    </span>
    <button class="ui-btn-ghost" type="button" @click=${addComputer.stop}>
      ${stop}
    </button>
  </li>`;
}

interface PageOptions extends ComputerRowOptions, PhotosOptions {
  others: readonly HomeComputer[];
}

/** A computer that is nobody's shows its code; the phone it is for scans that. */
function canShowCode(summary: ComputersSummary | undefined): boolean {
  return summary?.canShowCode === true && summary.isComputer;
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
  // While it shows its code a phone is being added, and adds none itself.
  if (summary?.code !== undefined) return computerCodePart();
  const isSaving = own.some((computer) => isSending(computer, options));
  const hint = watch(addComputerActor, ({ path: [state] }) => {
    // The sheet over the page says it until then.
    if (!isSaving || state === "codeWorked") return nothing;
    return html`<p class="text-sm text-muted">${t("own_computers.keep_both_open")}</p>`;
  });
  const asBackup = summary?.canShowCode ? phoneAsBackupPart() : nothing;
  // The first one is what the page is for; after that, or on a phone with nothing to save, it is an extra.
  const isFirst = isEmpty && !summary?.canShowCode;
  const look = isFirst ? "ui-btn-primary" : "ui-btn-ghost";
  return html`${list} ${hint}
    <button class=${look} type="button" data-add-computer @click=${addComputer.open}>
      ${t("own_computers.add")}
    </button>
    ${asBackup}`;
}

/** On somebody's computer: the last steps of adding it, then how much it has saved. */
function savingHerePart(saving: ComputerSaving | undefined) {
  const part = watch(computerCodeActor, ({ path: [state] }) => {
    if (state !== "codeUsed") return saving === undefined ? nothing : savingPart(saving);
    return html`<div class="flex flex-col gap-3 text-sm">
      ${stepsOnComputer("getting")} ${savingHint({})}
    </div>`;
  });
  return html`${part}`;
}

/** What the page shows on somebody's computer: whose it is, how much it has saved and what it did. */
function pageBody(summary: ComputersSummary | undefined, options: PageOptions) {
  if (summary?.owner !== undefined) {
    const { owner, saving } = summary;
    // A computer that was removed, or is about to be empty, has no albums to give.
    const isSaving = personHere(summary) !== undefined;
    const newPhone = isSaving ? newPhoneCodePart() : nothing;
    const progress = isSaving ? savingHerePart(saving) : nothing;
    // The bar counts the photos that are here.
    const hidesPhotos = savingStage(saving) === "saving";
    const did = isSaving ? activityPart(owner, { hidesPhotos }) : nothing;
    const albums = isSaving ? albumsToSavePart() : nothing;
    const startOver = owner.willStartOver ? nothing : startOverPart();
    const ids = owner.willStartOver ? nothing : ownerIds(owner);
    // A phone has no folder to save them in.
    const deleted = summary.isComputer ? deletedPhotosPart() : nothing;
    return html`${ownerPart(owner)} ${progress} ${albums} ${did} ${newPhone} ${deleted} ${ids} ${startOver}`;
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
