import type { OwnComputer } from "@justus/core";
import { watch } from "@mantaq/lit";
import { html, nothing, type TemplateResult } from "lit-html";
import { ref } from "lit-html/directives/ref.js";
import { presenceDot } from "#design/components/presence-dot.ts";
import { copy, t } from "../../copy/copy";
import {
  ownComputers,
  ownComputersActor,
  renameComputer,
  shutOutComputer,
} from "../../machines/own-computer/own-computers";
import { computerIn } from "../../machines/own-computer/own-computers-machine";
import { foldersActor } from "../../machines/folders-machine";
import { routerActor } from "../../machines/router-machine";
import { galleryActor } from "../../machines/gallery-machine";
import { computerSwitch } from "../computer-switch";
import { confirmAction } from "../confirm";
import { modalDialog } from "../modal-dialog";
import { showSaveOnceChanged } from "../save-name-button";
import { closeButton, sheet } from "../titled-sheet";
import { computerAlbumRows } from "./computer-album-rows";
import { deviceId } from "./device-id";

const modal = modalDialog();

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

/** Whether it is connected, and what it lacks of each album. */
function progressPart(computer: OwnComputer) {
  const { isOnline } = computer;
  const words = isOnline ? copy("home_computers.connected") : copy("home_computers.unreachable");
  const tone = isOnline ? "success" : "warning";
  const dot = presenceDot({ tone, label: words, size: "md", class: "shrink-0" });
  const rows = watch(foldersActor, ({ context: { folders, archived } }) =>
    watch(galleryActor, ({ context: { photos, hasList } }) =>
      watch(routerActor, ({ context: { page } }) => {
        // Without the photos, nothing tells what was added since a computer counted.
        if (!hasList) return nothing;
        const albums = [...folders, ...archived];
        return computerAlbumRows(computer, { albums, photos, openId: page?.params.id });
      }),
    ),
  );
  return html`<p class="mt-1 flex items-center gap-1.5 text-sm text-muted">
      <span aria-hidden="true">${dot}</span>${words}
    </p>
    ${rows}`;
}

function computerBody(computer: OwnComputer): TemplateResult {
  const { identity, name } = computer;
  return html`${progressPart(computer)}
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
    ${deviceId({ identity, label: t("own_computers.id_of_computer"), how: t("own_computers.where_id") })}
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
