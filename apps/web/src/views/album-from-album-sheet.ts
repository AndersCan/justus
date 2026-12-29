import { html, type TemplateResult } from "lit-html";
import { ref } from "lit-html/directives/ref.js";
import { watch } from "@mantaq/lit";
import { onOutput } from "@mantaq/sugar";
import { copy, t } from "../copy/copy";
import { open } from "../machines/router-machine";
import type { FriendAnswer } from "../machines/sharing/add-friend-machine";
import { albumFromAlbum, albumFromAlbumActor } from "../machines/sharing/album-from-album";
import {
  albumOpened,
  peopleAsked,
  type AlbumDraft,
  type AlbumPerson,
} from "../machines/sharing/album-from-album-machine";
import { nameList, type Person } from "../utils/people";
import { albumKindChoice } from "./album-kind-choice";
import { modalDialog } from "./modal-dialog";
import { toast } from "./toast";

const sheetModal = modalDialog(
  () => document.querySelector<HTMLElement>("[data-album-menu]") ?? undefined,
);

interface ToAskOptions {
  /** The people blocked on this phone, by identity. */
  blocked: Record<string, string>;
}

/** The people of an album a new one can ask: everyone else whose app says who they are and who is not blocked here. */
export function peopleToAsk(people: readonly Person[], options: ToAskOptions): AlbumPerson[] {
  const asked: AlbumPerson[] = [];
  for (const { you, identity, name, viewer } of people) {
    if (you || !identity || options.blocked[identity] !== undefined) continue;
    asked.push({ identity, name, role: viewer ? "reader" : "member" });
  }
  return asked;
}

function namesOf(answers: FriendAnswer[]) {
  return answers.length > 0 ? nameList(answers.map((answer) => answer.name)) : undefined;
}

/** Says who was asked, who is asked later, and who needs the link instead. */
export function sayWhoWasAsked(album: string, answers: FriendAnswer[]) {
  const asked = namesOf(answers.filter((answer) => answer.outcome === "asked"));
  const waiting = namesOf(answers.filter((answer) => answer.outcome === "waiting"));
  const missed = namesOf(
    answers.filter(({ outcome }) => outcome === "refused" || outcome === "unreachable"),
  );
  if (asked) toast(copy("album_from_album.asked", { names: asked, album }));
  if (waiting) toast(copy("album_from_album.waiting", { names: waiting }));
  if (missed) toast(copy("album_from_album.not_asked", { names: missed }));
}

onOutput(albumFromAlbumActor, (output) => {
  if (output.type === albumOpened.type) {
    const { albumId } = output.payload as { albumId: string };
    open(`/albums/${albumId}`);
  }
  if (output.type === peopleAsked.type) {
    const { name, answers } = output.payload as { name: string; answers: FriendAnswer[] };
    sayWhoWasAsked(name, answers);
  }
});

function submit(e: SubmitEvent) {
  e.preventDefault();
  const form = e.currentTarget as HTMLFormElement;
  const name = form.querySelector<HTMLInputElement>("[data-new-album-name]")?.value.trim();
  if (name) albumFromAlbum.create(name);
}

function personRow(person: AlbumPerson, isTicked: boolean) {
  return html`<li>
    <label
      class="flex w-full cursor-pointer items-center justify-between gap-2 py-3 text-sm font-medium text-fg"
    >
      <span class="min-w-0 break-words">${person.name}</span>
      <input
        type="checkbox"
        class="h-5 w-5 shrink-0"
        .checked=${isTicked}
        @change=${() => albumFromAlbum.toggle(person.identity)}
      />
    </label>
  </li>`;
}

interface SheetState {
  draft: AlbumDraft;
  isMaking: boolean;
  hasFailed: boolean;
}

function sheet({ draft, isMaking, hasFailed }: SheetState): TemplateResult {
  const title = copy("album_from_album.title", { album: draft.from });
  const createLabel = isMaking ? t("welcome.creating") : t("start_album.create_album");
  return html`<dialog class="ui-sheet-dialog" aria-label=${title} ${ref(sheetModal)}>
    <form class="justus-sheet ui-sheet" @submit=${submit}>
      <h3 class="break-words text-base font-semibold text-fg">${title}</h3>
      <p class="mt-2 text-sm text-muted">
        ${t("album_from_album.what_happens")}
      </p>
      <input
        class="ui-input mt-3 w-full"
        data-new-album-name
        autofocus
        required
        maxlength="60"
        aria-label=${copy("start_album.album_name")}
        placeholder=${copy("start_album.album_name")}
        ?disabled=${isMaking}
      />
      ${albumKindChoice()}
      <p class="ui-label mt-4">${t("invite.invite_people")}</p>
      <ul class="max-h-[40vh] divide-y divide-line overflow-y-auto">
        ${draft.people.map((person) => personRow(person, draft.ticked.includes(person.identity)))}
      </ul>
      ${
        hasFailed
          ? html`<p class="mt-3 text-sm text-fg" role="alert">
              ${t("album_from_album.could_not_make")}
            </p>`
          : null
      }
      <div class="mt-4 flex justify-end gap-2">
        <button
          type="button"
          class="ui-btn-ghost"
          data-dismiss
          ?disabled=${isMaking}
          @click=${() => albumFromAlbum.cancel()}
        >
          ${t("invite.close")}
        </button>
        <button type="submit" class="ui-btn-primary" ?disabled=${isMaking}>
          ${createLabel}
        </button>
      </div>
    </form>
  </dialog>`;
}

/** The sheet "New album with these people" opens. */
export function albumFromAlbumSheetView() {
  return watch(albumFromAlbumActor, (snapshot) => {
    const at = snapshot.path[0];
    if (at === "notStarting" || at === "askingPeople") return null;
    return sheet({
      draft: snapshot.context,
      isMaking: at === "makingAlbum",
      hasFailed: at === "couldNotMakeAlbum",
    });
  });
}
