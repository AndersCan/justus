import { html, nothing } from "lit-html";
import { ref } from "lit-html/directives/ref.js";
import { watch } from "@mantaq/lit";
import { onOutput } from "@mantaq/sugar";
import { addFriend, addFriendActor } from "../machines/sharing/add-friend";
import type {
  FriendAnswer,
  FriendChoice,
  FriendRole,
} from "../machines/sharing/add-friend-machine";
import { people } from "../machines/people-machine";
import { currentPage } from "../machines/router-machine";
import { nameList } from "../utils/people";
import { toast } from "./toast";
import { modalDialog } from "./modal-dialog";

import { copy, t } from "../copy/copy";
let opener: HTMLElement | null = null;
const addFriendModal = modalDialog(() => opener ?? undefined);

onOutput(addFriendActor, (e) => {
  const { names, role } = e.payload as { names: string[]; role: FriendRole };
  const list = nameList(names);
  toast(
    role === "reader"
      ? copy("add_friend_sheet.asked_to_join_as_viewers", { names: list })
      : copy("add_friend_sheet.asked_to_join_as_collaborators", { names: list }),
  );
});

/** Opens the sheet for this album. Focus goes back to the button when it closes. */
export function openAddFriend(
  button: HTMLElement,
  album: { folderId: string; albumName: string },
  friends: Record<string, string>,
  memberIdentities: string[],
) {
  opener = button;
  addFriend.openPicker({
    ...album,
    friends: Object.entries(friends).map(([identity, name]) => ({ identity, name })),
    memberIdentities,
  });
}

/** On a People page the picker is opened from the invite sheet, so closing it goes back there. */
function closeSheet() {
  addFriend.closePicker();
  if (currentPage()?.route === "album") people.openInvite();
}

interface RoleButtonOptions {
  role: FriendRole;
  disabled: boolean;
}

function roleButton(label: string, options: RoleButtonOptions) {
  return html`<button
    class="ui-btn-primary w-full"
    ?disabled=${options.disabled}
    @click=${() => addFriend.pickRole(options.role)}
  >
    ${label}
  </button>`;
}

function answerLine(a: FriendAnswer) {
  if (a.outcome === "asked") return copy("add_friend_sheet.asked", { name: a.name });
  if (a.outcome === "waiting") {
    return copy("add_friend_sheet.doesn_t_have_justus_open", { name: a.name });
  }
  return a.outcome === "refused"
    ? copy("add_friend_sheet.couldn_t_add_from_here", { name: a.name })
    : copy("add_friend_sheet.couldn_t_reach_ask_to", { name: a.name });
}

/** The sheet stays open between states, so autofocus has no say when Close or the asking line appears. */
function focusButton(el?: Element) {
  if (el instanceof HTMLElement) queueMicrotask(() => el.focus());
}

const closeButton = html`<div class="mt-4 flex justify-end">
  <button
    class="ui-btn-primary"
    data-add-friend-primary
    data-dismiss
    autofocus
    ${ref(focusButton)}
    @click=${closeSheet}
  >
    ${t("add_friend_sheet.close")}
  </button>
</div>`;

export function addFriendSheetView() {
  return watch(addFriendActor, (snapshot) => {
    const state = snapshot.path[0];
    const p = (snapshot.payload ?? {}) as {
      albumName: string;
      choices: FriendChoice[];
      friends: FriendChoice[];
      answers: FriendAnswer[];
    };
    const ticked = snapshot.context.ticked;
    const title = copy("add_friend_sheet.add_a_friend_to");
    let body;
    if (state === "choosingFriends") {
      const names = nameList(
        p.choices.filter((c) => ticked.includes(c.identity)).map((c) => c.name),
      );
      const none = ticked.length === 0;
      const viewersLabel = none
        ? copy("add_friend_sheet.add_nobody_yet_as_viewers")
        : copy("add_friend_sheet.add_as_viewers", { names });
      const collaboratorsLabel = none
        ? copy("add_friend_sheet.add_nobody_yet_as_collaborators")
        : copy("add_friend_sheet.add_as_collaborators", { names });
      body = html`<ul class="mt-3 divide-y divide-line">
          ${p.choices.map(
            (c, i) => html`<li>
              <label
                class="flex w-full cursor-pointer items-center justify-between gap-2 py-3 text-sm font-medium text-fg"
              >
                <span class="min-w-0 break-words">${c.name}</span>
                <input
                  type="checkbox"
                  class="h-5 w-5 shrink-0"
                  data-add-friend-primary=${i === 0 ? "" : nothing}
                  ?autofocus=${i === 0}
                  .checked=${ticked.includes(c.identity)}
                  @change=${() => addFriend.toggleFriend(c.identity)}
                />
              </label>
            </li>`,
          )}
        </ul>
        <p class="mt-3 text-sm text-muted">
          ${t("add_friend_sheet.they_see_who_is_in", { albumName: p.albumName })}
        </p>
        <div class="mt-3 flex flex-col gap-2">
          ${roleButton(viewersLabel, {
            role: "reader",
            disabled: none,
          })}
          ${roleButton(collaboratorsLabel, {
            role: "member",
            disabled: none,
          })}
        </div>
        <div class="mt-4 flex justify-end">
          <button class="ui-btn-ghost" data-dismiss @click=${closeSheet}>
            ${t("add_friend_sheet.close")}
          </button>
        </div>`;
    } else if (state === "askingFriends") {
      body = html`<div
        class="mt-3 flex items-center gap-3"
        role="status"
        tabindex="-1"
        ${ref(focusButton)}
      >
        <span
          class="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-line border-t-fg motion-reduce:animate-none"
        ></span>
        <div>
          <p class="text-sm font-medium text-fg">
            ${t("add_friend_sheet.asking", { name: nameList(p.friends.map((f) => f.name)) })}
          </p>
          <p class="text-sm text-muted">${t("add_friend_sheet.if_doesn_t_have_justus")}</p>
        </div>
      </div>`;
    } else if (state === "showingWhoWasAsked") {
      body = html`<ul class="mt-3 flex flex-col gap-2 text-sm text-fg" role="status">
          ${p.answers.map((a) => html`<li>${answerLine(a)}</li>`)}
        </ul>
        ${closeButton}`;
    } else {
      return null;
    }
    return html`<dialog class="ui-sheet-dialog" aria-label=${title} ${ref(addFriendModal)}>
      <div class="justus-sheet ui-sheet">
        <h3 class="break-words text-base font-semibold text-fg">${title}</h3>
        ${body}
      </div>
    </dialog>`;
  });
}
