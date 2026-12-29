import { listRow } from "#design/components/list-row.ts";
import { html, nothing, type TemplateResult } from "lit-html";
import type { FolderSummary, Friend } from "@justus/core";
import { watch } from "@mantaq/lit";
import { ref } from "lit-html/directives/ref.js";
import { repeat } from "lit-html/directives/repeat.js";
import { folders, foldersActor, foldersViewModel } from "../machines/folders-machine";
import { sync, syncActor, syncViewModel } from "../machines/sync-machine";
import { ownComputersActor } from "../machines/own-computer/own-computers";
import { pathFor } from "../machines/router-machine";
import { pictures, picturesActor } from "../machines/pictures-machine";
import { avatarBadge } from "./avatar";
import { personBadge } from "./person-badge";
import { cropAndSave, pickProfilePicture } from "./profile-picture-picker";
import { lastKnownPhotos, lostOriginalsLines } from "./lost-originals";
import { inNativeShell } from "./photo-picker";
import { errorBanner } from "./error-banner";
import { logsRow } from "./logs";
import { appLockSection, refreshAppLock } from "./app-lock";
import { densitySetting, themeSetting } from "./theme-toggle";
import { albumsChanging, friends, friendsActor, savedFriends } from "../machines/friends-machine";
import { blockedPeople, blocks, blocksActor, isBlocked } from "../machines/blocks-machine";
import { confirmAction, confirmWithCheckbox } from "./confirm";
import { albumsWithFriend, type FriendAlbum, isOutOfReach } from "../utils/friend-albums";
import { nameList } from "../utils/people";
import { gateway } from "../gateway";
import { kidModeActor } from "../kid-mode/kid-mode";
import { kidModeCard } from "../kid-mode/kid-mode-card";
import { isKidModeOn } from "../machines/kid-mode-machine";
import { addFriendSheetView } from "./add-friend-sheet";
import { addFriendRows } from "./friend-link-sheet";
import { friendSheetView, rememberFocus } from "./friend-sheet";
import { homeComputersRow } from "./home-computers";
import { showSaveOnceChanged } from "./save-name-button";
import { thisDevice } from "./this-device";
import { toast } from "./toast";

import { copy, t } from "../copy/copy";
type SyncViewModel = ReturnType<typeof syncViewModel>;
type FoldersViewModel = ReturnType<typeof foldersViewModel>;

function pickPictureFile(e: Event) {
  const input = e.target as HTMLInputElement;
  const photo = input.files?.[0];
  input.value = "";
  if (photo) void cropAndSave(photo);
}

async function removePicture() {
  const ok = await confirmAction({
    title: copy("settings.remove"),
    confirmLabel: copy("settings_friends.remove"),
    tone: "danger",
  });
  if (!ok) return;
  if (!(await pictures.setOwn())) toast(copy("settings.couldn_t_remove_the_picture"));
}

function removeFromMenu() {
  void removePicture();
}

function pictureRow(name: string) {
  return watch(picturesActor, ({ context: { own: picture } }) => {
    const avatar = avatarBadge(name || "?", picture, "ui-avatar-lg");
    const changeLabel = picture ? copy("settings.change_picture") : copy("settings.add_picture");
    const change = inNativeShell()
      ? html`<button class="ui-btn-ghost" type="button" @click=${pickProfilePicture}>
          ${changeLabel}
        </button>`
      : html`<label class="ui-btn-ghost cursor-pointer">
          ${changeLabel}
          <input class="sr-only" type="file" accept="image/*" @change=${pickPictureFile} />
        </label>`;
    const remove = picture
      ? html`<wa-dropdown placement="bottom-start" @wa-select=${removeFromMenu}>
          <button
            class="ui-icon-btn"
            slot="trigger"
            type="button"
            aria-label=${copy("lightbox.more_options")}
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
            >
              <circle cx="12" cy="5" r="2" />
              <circle cx="12" cy="12" r="2" />
              <circle cx="12" cy="19" r="2" />
            </svg>
          </button>
          <wa-dropdown-item variant="danger">${t("settings.remove")}</wa-dropdown-item>
        </wa-dropdown>`
      : nothing;
    return html`<div class="mb-4 flex items-center gap-4">
      ${avatar}
      <div class="flex flex-wrap items-center gap-2">${change}${remove}</div>
    </div>`;
  });
}

/** Reads this phone's ID once; without an answer the Profile card stays without it until Settings opens again. */
export async function refreshOwnId(load = gateway.friends.ownWords) {
  if (friendsActor.snapshot().context.ownId !== undefined) return;
  const [, result] = await load();
  if (result?.words) friends.ownIdRead(result.words);
}

function ownIdBlock() {
  return watch(friendsActor, ({ context: { ownId } }) =>
    ownId === undefined
      ? nothing
      : html`<div class="mt-5 border-t border-line pt-4" data-own-id>
          <h3 class="ui-label mb-1">${t("settings.your_id")}</h3>
          <p class="select-text break-words text-lg font-semibold text-fg" data-own-words>${ownId}</p>
          <p class="mt-1 text-sm text-fg">${t("settings.your_id_is_for")}</p>
        </div>`,
  );
}

function profileSection(view: FoldersViewModel) {
  const saving = view.state === "savingName";
  /** Until the stored name loads the field stays off: a typed name must not be replaced by it. */
  const nameMissing = view.userName === "";
  return html`
    <section class="ui-card p-5">
      <h2 class="ui-label mb-1">${t("settings.profile")}</h2>
      <p class="mb-4 text-sm text-fg">${t("settings.your_name_is_shown_to")}</p>
      ${pictureRow(view.userName)}
      <form
        class="flex flex-col gap-2 sm:flex-row"
        @submit=${(e: SubmitEvent) => {
          e.preventDefault();
          const input = (e.target as HTMLFormElement).querySelector("input") as HTMLInputElement;
          const name = input.value.trim();
          if (name && name !== view.userName) folders.rename(name);
        }}
      >
        <input
          class="ui-input flex-1"
          placeholder=${copy("settings.your_name")}
          aria-label=${copy("settings.your_name")}
          ?disabled=${nameMissing}
          .value=${view.userName}
          spellcheck="false"
          autocomplete="name"
          @input=${(e: Event) => showSaveOnceChanged(e.target as Element, view.userName)}
        />
        <button
          class="ui-btn-primary hidden"
          type="submit"
          data-save-name
          ?disabled=${saving}
          ${ref((button) => showSaveOnceChanged(button, view.userName))}
        >
          ${saving ? copy("settings.saving") : copy("settings.save")}
        </button>
      </form>
      ${ownIdBlock()}
    </section>
  `;
}

function appearanceSection() {
  return html`
    <section class="ui-card p-5">
      <h2 class="ui-label mb-3">${t("settings.appearance")}</h2>
      ${themeSetting()}
      <h3 class="ui-label mb-3 mt-5">${t("settings.photo_grid")}</h3>
      ${densitySetting()}
    </section>
  `;
}

function helpSection() {
  return listRow({
    title: t("help.help"),
    subtitle: t("settings.how_peer_to_peer_works"),
    href: pathFor("help"),
    chevron: true,
  });
}

function storageSection() {
  return watch(ownComputersActor, () =>
    listRow({
      title: t("storage.storage"),
      subtitle: t("storage.what_it_shows", { device: thisDevice() }),
      href: pathFor("storage"),
      chevron: true,
    }),
  );
}

interface RemoveFriendOptions {
  identity: string;
  name: string;
  remove: (identity: string, albums?: FriendAlbum[]) => void;
  readAlbums: () => Promise<FriendAlbum[]>;
}

/** The albums this phone runs with the friend in them, read now; none when the read fails. */
async function readFriendAlbums(identity: string): Promise<FriendAlbum[]> {
  const [, result] = await gateway.folders();
  const reply = result as { folders?: FolderSummary[]; archived?: FolderSummary[] } | undefined;
  return albumsWithFriend({
    albums: [...(reply?.folders ?? []), ...(reply?.archived ?? [])],
    identity,
  });
}

/** The originals an album loses with the friend, after the album's name. */
function lostIn({ id, name: album, keys }: FriendAlbum, name: string): string[] {
  const photos = lastKnownPhotos(id);
  const lines = keys.flatMap((key) => lostOriginalsLines(photos, { key, name }));
  return lines.length === 0 ? [] : [`${album}: ${lines.join(" ")}`];
}

let readingAlbums = false;

async function removeFriend(options: RemoveFriendOptions) {
  const { identity, name, remove } = options;
  // A second tap while the albums are read would open a second dialog.
  if (readingAlbums) return;
  readingAlbums = true;
  const albums = await options.readAlbums();
  readingAlbums = false;
  if (albums.length === 0) {
    const ok = await confirmAction({
      title: copy("settings_friends.confirm_title", { name }),
      detail: copy("settings_friends.confirm_detail", { name }),
      confirmLabel: copy("settings_friends.remove"),
      tone: "danger",
    });
    if (ok) remove(identity);
    return;
  }
  const albumNames = nameList(albums.map((album) => album.name));
  const answer = await confirmWithCheckbox({
    title: copy("settings_friends.confirm_title", { name }),
    detail: copy("settings_friends.confirm_detail_shared", { name }),
    confirmLabel: copy("settings_friends.remove"),
    tone: "danger",
    checkboxLabel: copy("settings_friends.also_remove", { name, albums: albumNames }),
    checkboxHint: [
      copy("settings_friends.also_remove_hint", { name, n: albums.length }),
      ...albums.flatMap((album) => lostIn(album, name)),
    ].join(" "),
  });
  if (answer.ok) remove(identity, answer.checked ? albums : undefined);
}

/** A failed album load hides its banner once the name is known; a rename failure and a fatal error never hide. */
interface LoadFailureInput {
  loadFailed: boolean;
  userName: string;
  fatal: boolean;
  renameFailed: boolean;
}

export function hidesLoadFailure(input: LoadFailureInput): boolean {
  return input.loadFailed && input.userName !== "" && !input.fatal && !input.renameFailed;
}

/** People this phone has blocked, each with Unblock; hidden when nobody is blocked. */
export function blockedSection(
  actor: typeof blocksActor = blocksActor,
  unblock: (identity: string) => void = blocks.unblock,
) {
  return watch(actor, (snapshot) => {
    if (snapshot.path[0] === "loadingBlocks") return null;
    const rows = blockedPeople(snapshot.context.blocked);
    if (rows.length === 0) return nothing;
    return html`<section class="ui-card p-5" data-blocked-people>
      <h2 class="ui-label mb-1">${t("settings_blocked.heading")}</h2>
      <ul class="divide-y divide-line">
        ${rows.map(
          (r) => html`<li class="flex items-center justify-between gap-3 py-2">
            <span class="min-w-0 flex-1 [overflow-wrap:anywhere]">${r.name}</span>
            <button
              class="ui-btn-ghost"
              type="button"
              aria-label=${copy("settings_blocked.unblock_label", { name: r.name })}
              @click=${() => unblock(r.identity)}
            >
              ${t("settings_blocked.unblock")}
            </button>
          </li>`,
        )}
      </ul>
    </section>`;
  });
}

const ALBUMS_UNKNOWN = new Set(["albumsNotLoaded", "loadingAlbums", "couldNotLoadAlbums"]);

interface OutOfReachOptions {
  met: readonly string[] | undefined;
}

/** After a move to a new phone the friends are on the list, but only an album or a new friend link brings the phones together. */
function outOfReachLine(friend: Friend, options: OutOfReachOptions) {
  return watch(foldersActor, ({ path, context }) => {
    const { folders: shown, archived } = context;
    const isUnknown = ALBUMS_UNKNOWN.has(path[0] ?? "") && shown.length + archived.length === 0;
    const { identity, name } = friend;
    const albums = { folders: shown, archived };
    if (isUnknown || !isOutOfReach({ identity, met: options.met, ...albums })) return nothing;
    return html`<p class="w-full text-sm text-muted [overflow-wrap:anywhere]" data-out-of-reach>
      ${t("settings_friends.out_of_reach", { name })}
    </p>`;
  });
}

export function friendsSection(
  actor: typeof friendsActor = friendsActor,
  remove: (identity: string, albums?: FriendAlbum[]) => void = friends.remove,
  open: typeof friends.open = friends.open,
  readAlbums: (identity: string) => Promise<FriendAlbum[]> = readFriendAlbums,
) {
  return watch(blocksActor, (blocked) => friendsCard(blocked, { actor, remove, open, readAlbums }));
}

interface FriendsCardOptions {
  actor: typeof friendsActor;
  remove: (identity: string, albums?: FriendAlbum[]) => void;
  open: typeof friends.open;
  readAlbums: (identity: string) => Promise<FriendAlbum[]>;
}

/** The saved friends. Somebody blocked stands under Blocked people instead, until they are unblocked. */
function friendsCard(
  blocked: ReturnType<typeof blocksActor.snapshot>,
  options: FriendsCardOptions,
) {
  const { actor, remove, open, readAlbums } = options;
  return watch(actor, (snapshot) => {
    if (snapshot.path[0] === "loadingFriends") return null;
    const saved = savedFriends(snapshot.context.friends);
    const rows = saved.filter(({ identity }) => !isBlocked(blocked, identity));
    const empty =
      saved.length === 0
        ? html`<p class="text-sm text-muted">${t("settings_friends.empty")}</p>`
        : nothing;
    const removing =
      snapshot.path[0] === "removingFriend" || snapshot.path[0] === "removingFromAlbums";
    const changing = albumsChanging(snapshot);
    const progress = changing
      ? html`<p class="mb-2 text-sm text-muted" role="status">
          ${t("settings_friends.removing_from", {
            name: changing.name,
            albums: nameList(changing.albums),
          })}
        </p>`
      : nothing;
    return html`<section class="ui-card p-5">
      <h2 class="ui-label mb-1">${t("settings_friends.friends")}</h2>
      ${progress}
      ${
        rows.length === 0
          ? empty
          : html`<ul class="divide-y divide-line">
              ${repeat(
                rows,
                (f) => f.identity,
                (f) => html`<li class="flex flex-wrap items-center justify-between gap-3 py-2">
                  <button
                    class="ui-btn-ghost min-w-0 flex-1 basis-[min-content] flex-wrap justify-start gap-3 text-left"
                    type="button"
                    data-friend-open
                    ?disabled=${removing}
                    @click=${(e: Event) => {
                      rememberFocus(e.currentTarget as HTMLElement);
                      open({ identity: f.identity, ownName: f.name });
                    }}
                  >
                    ${personBadge({ name: f.name, identity: f.identity })}
                    <span class="min-w-0 flex-1 basis-[min-content] break-words">${f.name}</span>
                  </button>
                  <button
                    class="ui-btn-ghost"
                    type="button"
                    ?disabled=${removing}
                    aria-label=${copy("settings_friends.remove_label", { name: f.name })}
                    @click=${() =>
                      removeFriend({
                        identity: f.identity,
                        name: f.name,
                        remove,
                        readAlbums: () => readAlbums(f.identity),
                      })}
                  >
                    ${t("settings_friends.remove")}
                  </button>
                  ${outOfReachLine(f, { met: snapshot.context.met })}
                </li>`,
              )}
            </ul>`
      }
      ${addFriendRows()}
    </section>`;
  });
}

function advancedSection() {
  return html`<details class="text-xs text-muted">
    <summary class="ui-label ui-fold">${t("settings.advanced")}</summary>
    <div class="mt-3 space-y-5">
      ${listRow({
        title: t("compare_photo.compare_photo_quality"),
        subtitle: t("compare_photo.what_it_shows"),
        href: pathFor("comparePhoto"),
        chevron: true,
      })}
      ${logsRow()}
    </div>
  </details>`;
}

interface SettingsBody {
  foldersVm: FoldersViewModel;
  syncVm: SyncViewModel;
  kidModeSwitch: TemplateResult;
}

function heading() {
  return html`<h1 class="text-2xl font-semibold tracking-tight text-fg">
    ${t("settings.settings")}
  </h1>`;
}

function bindingsBody(options: SettingsBody) {
  const { foldersVm, syncVm, kidModeSwitch } = options;
  const { state, error, fatal } = syncVm;
  /** A failed album load is not shown once the name is known: the page still works without the list. */
  const loadFailed = state === "couldNotCheckAlbum" || foldersVm.state === "couldNotLoadAlbums";
  const banner = hidesLoadFailure({
    loadFailed,
    userName: foldersVm.userName,
    fatal: fatal || foldersVm.fatal,
    renameFailed: foldersVm.state === "couldNotSaveName",
  })
    ? nothing
    : errorBanner(error || foldersVm.error, {
        whatFailed: copy("error.couldn_t_load_your_albums"),
        onRetry:
          loadFailed && !fatal && !foldersVm.fatal
            ? () => {
                if (sync.state() === "couldNotCheckAlbum") sync.refresh();
                folders.retry();
              }
            : undefined,
        onReload: fatal || foldersVm.fatal ? () => window.location.reload() : undefined,
      });
  return html`
    <div class="max-w-2xl space-y-5">
      ${heading()}

      ${banner}
      ${profileSection(foldersVm)} ${appearanceSection()} ${kidModeSwitch} ${appLockSection()} ${friendsSection()}
      ${homeComputersRow()} ${blockedSection()} ${storageSection()} ${helpSection()} ${advancedSection()}
    </div>
    ${friendSheetView()} ${addFriendSheetView()}
  `;
}

export function settingsView() {
  void refreshAppLock();
  return watch(kidModeActor, (kid) => {
    const kidModeSwitch = kidModeCard(kid);
    if (isKidModeOn(kid)) {
      return html`<div class="max-w-2xl space-y-5">${heading()} ${kidModeSwitch}</div>`;
    }
    void refreshOwnId();
    void friends.readMet();
    return watch(foldersActor, (fs) =>
      watch(syncActor, (ss) =>
        bindingsBody({
          foldersVm: foldersViewModel(fs),
          syncVm: syncViewModel(ss),
          kidModeSwitch,
        }),
      ),
    );
  });
}
