import type { ComputerProgress, OwnComputer } from "@justus/core";
import { watch } from "@mantaq/lit";
import { html, nothing, type TemplateResult } from "lit-html";
import { ref } from "lit-html/directives/ref.js";
import { copy, t } from "../../copy/copy";
import {
  ownComputers,
  ownComputersActor,
  renameComputer,
  shutOutComputer,
} from "../../machines/own-computer/own-computers";
import { computerIn } from "../../machines/own-computer/own-computers-machine";
import { foldersActor } from "../../machines/folders-machine";
import { computerSwitch } from "../computer-switch";
import { confirmAction } from "../confirm";
import { modalDialog } from "../modal-dialog";
import { showSaveOnceChanged } from "../save-name-button";
import { closeButton, sheet } from "../titled-sheet";

const modal = modalDialog();

interface ProgressOptions {
  isOnline: boolean;
}

/** Under the computer's name: "42 photos left to save", or that it has everything, without the originals somebody cleared there. While it is off, only what it had then. */
export function progressWords(saves: ComputerProgress, options: ProgressOptions): string {
  const { photosLeft, albumsLeft, notKept: n = 0 } = saves;
  if (albumsLeft > 0) return copy("own_computers.albums_left_here", { n: albumsLeft });
  if (photosLeft > 0) return copy("own_computers.photos_left_here", { n: photosLeft });
  if (n > 0 && options.isOnline) return copy("own_computers.has_everything_except_here", { n });
  if (n > 0) return copy("own_computers.had_everything_except_here", { n });
  return options.isOnline
    ? copy("own_computers.has_everything_here")
    : copy("own_computers.had_everything_here");
}

/** The same where its name does not stand above: "42 photos left to save to Home Mac". */
export function namedProgress(computer: OwnComputer): string | undefined {
  const { name, saves, isOnline } = computer;
  if (saves === undefined) return undefined;
  const { photosLeft: n, albumsLeft, notKept = 0 } = saves;
  if (albumsLeft === 0 && n > 0) return copy("own_computers.photos_left", { n, name });
  const hasAll = albumsLeft === 0 && notKept === 0;
  if (hasAll && isOnline) return copy("own_computers.has_everything", { name });
  return progressWords(saves, { isOnline });
}

function saveName(event: SubmitEvent, computer: OwnComputer): void {
  event.preventDefault();
  if (!(event.currentTarget instanceof HTMLFormElement)) return;
  const typed = new FormData(event.currentTarget).get("name");
  const name = typeof typed === "string" ? typed.trim() : "";
  if (name === "" || name === computer.name) return;
  void renameComputer({ identity: computer.identity, name });
}

async function remove(computer: OwnComputer): Promise<void> {
  const { name } = computer;
  const isSure = await confirmAction({
    title: copy("own_computers.remove_question", { name }),
    detail: copy("own_computers.remove_detail"),
    confirmLabel: copy("own_computers.remove", { name }),
    tone: "danger",
  });
  if (isSure) await shutOutComputer(computer);
}

/** The switch for join requests, for who is the Admin of an album: nobody else gets any. */
function requestsPart(computer: OwnComputer) {
  const { identity, name } = computer;
  return watch(foldersActor, ({ context }) => {
    const albums = [...context.folders, ...context.archived];
    if (!albums.some(({ role }) => role === "creator")) return nothing;
    return html`<div class="mt-4 border-y border-line">
      ${computerSwitch({ identity, name, isPaired: true })}
    </div>`;
  });
}

function computerBody(computer: OwnComputer): TemplateResult {
  const { name, saves } = computer;
  const progress =
    saves === undefined
      ? nothing
      : html`<p class="mt-1 text-sm text-muted" data-computer-progress>
          ${progressWords(saves, computer)}
        </p>`;
  return html`${progress}
    <form class="mt-4" @submit=${(event: SubmitEvent) => saveName(event, computer)}>
      <label class="block text-sm font-medium text-fg" for="computer-name">
        ${t("own_computers.name")}
      </label>
      <div class="mt-1 flex gap-2">
        <input
          id="computer-name"
          name="name"
          class="ui-input min-w-0 flex-1"
          maxlength="40"
          autocomplete="off"
          .value=${name}
          @input=${(event: Event) => showSaveOnceChanged(event.target as Element, name)}
        />
        <button
          class="ui-btn-primary hidden"
          type="submit"
          data-save-name
          ${ref((button) => showSaveOnceChanged(button, name))}
        >
          ${t("friend_sheet.save")}
        </button>
      </div>
    </form>
    ${requestsPart(computer)}
    <button
      class="ui-btn-ghost mt-6 text-danger-fg"
      type="button"
      data-remove-computer
      @click=${() => remove(computer)}
    >
      ${t("own_computers.remove", { name })}
    </button>
    ${closeButton({ close: ownComputers.close })}`;
}

/** The sheet of one of the person's computers. */
export function computerSheet(): TemplateResult {
  return html`${watch(ownComputersActor, ({ path, payload, context }) => {
    if (path[0] !== "showingComputer") return nothing;
    const computer = computerIn(context, payload as { identity: string });
    if (computer === undefined) return nothing;
    return sheet(computer.name, { modal, body: computerBody(computer), startsOnTitle: true });
  })}`;
}
