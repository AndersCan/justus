import { listRow } from "#design/components/list-row.ts";
import { html, nothing, type TemplateResult } from "lit-html";
import { watch } from "@mantaq/lit";
import { ref } from "lit-html/directives/ref.js";
import { folders, foldersActor, foldersViewModel } from "../machines/folders-machine";
import { sync, syncActor, syncViewModel } from "../machines/sync-machine";
import { ownComputersActor } from "../machines/own-computer/own-computers";
import { pathFor } from "../machines/router-machine";
import { pictures, picturesActor } from "../machines/pictures-machine";
import { avatarBadge } from "./avatar";
import { cropAndSave, pickProfilePicture } from "./profile-picture-picker";
import { inNativeShell } from "./photo-picker";
import { errorBanner } from "./error-banner";
import { logsRow } from "./logs";
import { appLockSection, refreshAppLock } from "./app-lock";
import { themeSetting } from "./theme-toggle";
import { friends, friendsActor } from "../machines/friends-machine";
import { blockedPeople, blocks, blocksActor } from "../machines/blocks-machine";
import { confirmAction } from "./confirm";
import { gateway } from "../gateway";
import { kidModeActor } from "../kid-mode/kid-mode";
import { kidModeCard } from "../kid-mode/kid-mode-card";
import { isKidModeOn } from "../machines/kid-mode-machine";
import { homeComputersRow, thisComputerRow } from "./home-computers";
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
      ${profileSection(foldersVm)} ${thisComputerRow()} ${appearanceSection()} ${kidModeSwitch} ${appLockSection()}
      ${homeComputersRow()} ${blockedSection()} ${storageSection()} ${helpSection()} ${advancedSection()}
    </div>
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
