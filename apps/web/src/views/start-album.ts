import { html, render } from "lit-html";
import { ref } from "lit-html/directives/ref.js";
import {
  FOLDERS_STATES,
  folders,
  foldersActor,
  foldersViewModel,
} from "../machines/folders-machine";
import { onStateChange } from "../machines/actor-utils";

import { copy, t } from "../copy/copy";
import { modalDialog } from "./modal-dialog";
import { toast } from "./toast";

const albumModal = modalDialog();

/** The name of an album that could not be made, so the next try starts with it. */
let nameNotMade = "";

interface AskAlbumNameOptions {
  confirmLabel: string;
}

/** The "New album" sheet in Photos.
 * Resolves the new album's name, or
 * undefined on Cancel / Escape / backdrop tap. Same overlay pattern as
 * `confirmAction`. */
function askAlbumName(options: AskAlbumNameOptions): Promise<string | undefined> {
  return new Promise((resolve) => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    function close(result: string | undefined) {
      render(null, host);
      host.remove();
      resolve(result);
    }
    function cancel() {
      close(undefined);
    }
    render(
      html`
        <dialog
          class="ui-sheet-dialog"
          aria-label=${copy("start_album.start_an_album")}
          ${ref(albumModal)}
        >
          <form
            class="justus-sheet ui-sheet"
            @submit=${(e: SubmitEvent) => {
              e.preventDefault();
              const input = (e.target as HTMLFormElement).querySelector("input");
              const name = input?.value.trim() ?? "";
              if (name) close(name);
            }}
          >
            <h3 class="text-base font-semibold text-fg">${t("start_album.start_an_album")}</h3>
            <input
              class="ui-input mt-4 w-full"
              placeholder=${copy("start_album.album_name_e_g_summer")}
              aria-label=${copy("start_album.album_name")}
              maxlength="60"
              value=${nameNotMade}
              required
              autofocus
            />
            <div class="mt-4 flex justify-end gap-2">
              <button
                class="ui-btn-ghost"
                type="button"
                data-dismiss
                @click=${cancel}
              >
                ${t("start_album.cancel")}
              </button>
              <wa-button variant="brand" type="submit">${options.confirmLabel}</wa-button>
            </div>
          </form>
        </dialog>
      `,
      host,
    );
  });
}

/** The longest wait for the list of albums, which the app also reads when it opens. */
const SETTLE_WAIT_MS = 10_000;

function isSettled(): boolean {
  return foldersViewModel(foldersActor.snapshot()).settled;
}

/** Whether the albums can be changed now, once a list still being read is in. */
function albumsSettled(): Promise<boolean> {
  if (isSettled()) return Promise.resolve(true);
  return new Promise((resolve) => {
    function end() {
      stop();
      clearTimeout(limit);
      resolve(isSettled());
    }
    const stop = foldersActor.on("change", {
      fn: () => {
        if (isSettled()) end();
      },
    });
    const limit = setTimeout(end, SETTLE_WAIT_MS);
  });
}

/** Creates an album through the folders actor and resolves its id once the
 * create lands (null if it fails or the actor is busy). */
async function createAlbum(name: string): Promise<string | null> {
  if (!(await albumsSettled())) return null;
  return new Promise((resolve) => {
    let started = false;
    const stop = onStateChange(foldersActor, FOLDERS_STATES, (state) => {
      if (state === "creatingAlbum") {
        started = true;
        return;
      }
      if (!started) return;
      stop();
      const { error, activeId } = foldersActor.snapshot().context;
      resolve(state === "showingAlbums" && !error ? activeId : null);
    });
    folders.create(name);
    // A create the actor refused never leaves `ok`.
    setTimeout(() => {
      if (started) return;
      stop();
      resolve(null);
    }, 1000);
  });
}

/** Asks for a name and creates the album. Resolves its id, or null: then a toast has said it was not made, unless the person closed the sheet. */
export async function startAlbum(
  confirmLabel = copy("start_album.create_album"),
): Promise<string | null> {
  const name = await askAlbumName({ confirmLabel });
  if (!name) return null;
  const id = await createAlbum(name);
  nameNotMade = id ? "" : name;
  if (!id) toast(copy("album_from_album.could_not_make"));
  return id;
}
