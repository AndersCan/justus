import { html, nothing } from "lit-html";
import { ref } from "lit-html/directives/ref.js";
import { copy, t } from "../copy/copy";
import { people } from "../machines/people-machine";
import { alertIfComputerUnreachable } from "./computer-alert";
import { phoneAdded, sync, syncActor, type syncViewModel } from "../machines/sync-machine";
import { friendlyError } from "../utils/friendly-error";
import { errorDetails } from "./error-details";
import { toast } from "./toast";

type SyncVm = ReturnType<typeof syncViewModel>;

/** Why the phone could not be added. Shown by its form, far below the top of the page where other problems are. */
export function addByCodeProblem(syncVm: SyncVm) {
  const isAddFailed = syncVm.state === "couldNotAddMember" && !syncVm.fatal;
  return isAddFailed ? syncVm.error : undefined;
}

syncActor.on("output", {
  fn: (event) => {
    if (!phoneAdded.is(event)) return;
    document.querySelector<HTMLFormElement>("form[data-add-by-code]")?.reset();
    toast(event.payload.isInvited ? copy("album.phone_invited") : copy("album.phone_can_add"));
    const album = syncActor.snapshot().context.status?.folder.id;
    if (album) alertIfComputerUnreachable([album]);
  },
});

function addByCode(event: SubmitEvent) {
  event.preventDefault();
  const form = event.currentTarget;
  if (!(form instanceof HTMLFormElement)) return;
  const code = form.querySelector<HTMLInputElement>("[data-k]")?.value.trim();
  // No name to type: each person's own phone says it.
  if (code) sync.enroll(code, "");
}

/** The form is the last thing on the page, so its answer would come up behind the tab bar. */
function bringIntoView(line: Element | undefined) {
  // Called before the line is on the page.
  if (line) requestAnimationFrame(() => line.scrollIntoView({ block: "nearest" }));
}

/** What went wrong and, when only an invite link helps, the button for it. That the person is in already is no fault. */
function problemLine(problem: string) {
  const text = friendlyError(problem, copy("error.couldn_t_add_this_phone"));
  const isInAlready = text === copy("error.they_can_already_add_photos");
  const look = isInAlready ? "text-fg" : "text-danger-fg";
  const inviteButton = html`<button
    class="ui-btn-ghost mt-2 w-full sm:w-auto"
    type="button"
    aria-haspopup="dialog"
    @click=${people.openInvite}
  >
    ${t("invite.invite_people")}
  </button>`;
  const nextStep = text === copy("error.couldn_t_add_this_phone") ? inviteButton : nothing;
  return html`<div class="scroll-mb-28" ${ref(bringIntoView)}>
    <p class="mt-2 text-sm ${look}" role="alert">${text}</p>
    ${isInAlready ? nothing : errorDetails(problem)} ${nextStep}
  </div>`;
}

/** Adding somebody by the code their phone shows: a troubleshooting path, so it lives under
 * Advanced; everyday approval goes through the requests above. */
export function addByCodeSection(syncVm: SyncVm, status: NonNullable<SyncVm["status"]>) {
  if (status.folder.role !== "creator") return nothing;
  const { settled, busy } = syncVm;
  const problem = addByCodeProblem(syncVm);
  const problemPart = problem ? problemLine(problem) : nothing;
  const label = busy ? t("album.adding_phone") : t("album.enroll");
  return html`
    <section class="mt-5">
      <h3 class="text-sm font-semibold text-fg">${t("album.add_a_member_by_drive")}</h3>
      <p class="mb-3 mt-1 text-sm">${t("album.paste_a_device_s_drive")}</p>
      <form class="flex flex-col gap-2 sm:flex-row" data-add-by-code @submit=${addByCode}>
        <input
          class="ui-input flex-1"
          placeholder=${copy("album.device_drive_key_hex")}
          aria-label=${copy("album.device_drive_key")}
          data-k
          spellcheck="false"
          autocapitalize="none"
          autocomplete="off"
          autocorrect="off"
        />
        <button class="ui-btn-ghost" type="submit" ?disabled=${busy || !settled}>${label}</button>
      </form>
      ${problemPart}
    </section>
  `;
}
