import { html, nothing } from "lit-html";
import { ref } from "lit-html/directives/ref.js";
import { onOutput } from "@mantaq/sugar";
import type { Flag } from "@justus/core";
import {
  flagActionFailed,
  flags,
  flagsActor,
  flagsFolderId,
  flagsList,
  flagsSheetOpen,
  reportedPersonRemoved,
} from "../machines/flags-machine";
import { alertIfComputerUnreachable } from "./computer-alert";
import { toast } from "./toast";
import { modalDialog } from "./modal-dialog";
import { confirmAction } from "./confirm";
import { addedLeavesLine, lastKnownPhotos, lostOriginalsLines } from "./lost-originals";
import { copy } from "../copy/copy";
import { NEW_PHONE_CANNOT_DELETE_YET_CODE, notDeletedText } from "./own-computers/not-allowed-yet";

const reportsModal = modalDialog();

type FlagAction = "removePhoto" | "removeMember";

interface ActOnOptions {
  action: FlagAction;
}

interface FailedAction {
  code?: string;
  photoId?: string;
}

/** A new phone can't delete the reported photo yet; anything else can be tried again. */
function actionFailedText(failed: FailedAction): string {
  const { code, photoId } = failed;
  const photo = lastKnownPhotos(flagsFolderId() ?? "").find(({ id }) => id === photoId);
  return code === NEW_PHONE_CANNOT_DELETE_YET_CODE && photo !== undefined
    ? notDeletedText({ name: photo.name, code })
    : copy("reports_sheet.action_failed");
}

onOutput(flagsActor, (e) => {
  if (flagActionFailed.is(e)) toast(actionFailedText(e.payload));
  if (!reportedPersonRemoved.is(e)) return;
  const { folderId, memberKey, name } = e.payload;
  alertIfComputerUnreachable([folderId], { removed: { name, keys: [memberKey] } });
});

/** What removing the person does. In an Originals album the photos nobody can get after it come first, for they cannot be brought back. */
function removeMemberDetail(flag: Flag): string {
  const detail = copy("reports_sheet.remove_member_confirm_detail");
  const { driveKey: key, name } = flag.about;
  const photos = lastKnownPhotos(flagsFolderId() ?? "");
  if (!photos.some(({ original }) => original !== undefined)) return detail;
  const person = { key, name };
  const lines = [...lostOriginalsLines(photos, person), detail];
  const added = addedLeavesLine(photos, person);
  if (added !== "") lines.push(added);
  return lines.join("\n");
}

function confirmFor(flag: Flag, options: ActOnOptions) {
  if (options.action === "removePhoto") {
    return {
      title: copy("reports_sheet.remove_photo_confirm_title"),
      detail: copy("reports_sheet.remove_photo_confirm_detail"),
      confirmLabel: copy("settings_friends.remove"),
      tone: "danger" as const,
    };
  }
  return {
    title: copy("reports_sheet.remove_member_confirm_title", { name: flag.about.name }),
    detail: removeMemberDetail(flag),
    confirmLabel: copy("settings_friends.remove"),
    tone: "danger" as const,
  };
}

/** Remove photo or remove person asks first; the report is dismissed only once the action worked. */
async function actOn(flag: Flag, options: ActOnOptions) {
  const ok = await confirmAction(confirmFor(flag, options));
  if (ok) flags.act({ id: flag.id, action: options.action });
}

/** The row's buttons carry the report id and action; one handler reads them back. */
function onReportAction(e: Event) {
  const el = e.currentTarget as HTMLElement;
  const flag = flagsList().find((f) => f.id === el.dataset.reportId);
  if (!flag) return;
  const action = el.dataset.reportAction;
  if (action === "dismiss") flags.dismiss(flag.id);
  else if (action === "removePhoto" || action === "removeMember") void actOn(flag, { action });
}

function removePhotoButton(flag: Flag) {
  if (!flag.about.photoId) return nothing;
  return html`<button
    class="ui-btn-ghost"
    type="button"
    data-report-id=${flag.id}
    data-report-action="removePhoto"
    data-report-remove-photo
    @click=${onReportAction}
  >
    ${copy("reports_sheet.remove_photo")}
  </button>`;
}

function photoLine(flag: Flag) {
  if (!flag.about.photoId) return nothing;
  return html`<p class="mt-1 text-xs text-muted" data-report-photo>${copy("reports_sheet.photo")}</p>`;
}

function noteLine(flag: Flag) {
  if (!flag.note) return nothing;
  return html`<p class="mt-1 text-sm text-muted break-words" data-report-note>${flag.note}</p>`;
}

function reasonText(reason: Flag["reason"]): string {
  switch (reason) {
    case "sexual":
      return copy("report_sheet.reason_sexual");
    case "violence":
      return copy("report_sheet.reason_violence");
    case "harassment":
      return copy("report_sheet.reason_harassment");
    case "spam":
      return copy("report_sheet.reason_spam");
    case "other":
      return copy("report_sheet.reason_other");
  }
}

function reportRow(flag: Flag) {
  return html`<li class="border-b border-line py-3" data-report-id=${flag.id}>
    <p class="text-sm font-medium text-fg break-words">
      ${copy("reports_sheet.reported_by", { name: flag.from.name })}
    </p>
    <p class="text-sm text-fg break-words">
      ${copy("reports_sheet.about", { name: flag.about.name })}
    </p>
    <p class="mt-1 text-sm text-fg" data-report-reason>${reasonText(flag.reason)}</p>
    ${noteLine(flag)} ${photoLine(flag)}
    <div class="mt-2 flex flex-wrap justify-end gap-2">
      ${removePhotoButton(flag)}
      <button
        class="ui-btn-ghost"
        type="button"
        data-report-id=${flag.id}
        data-report-action="removeMember"
        data-report-remove-member
        @click=${onReportAction}
      >
        ${copy("reports_sheet.remove_from_album")}
      </button>
      <button
        class="ui-btn-ghost"
        type="button"
        data-report-id=${flag.id}
        data-report-action="dismiss"
        data-report-dismiss
        @click=${onReportAction}
      >
        ${copy("gallery.dismiss")}
      </button>
    </div>
  </li>`;
}

function reportItems(list: readonly Flag[]) {
  return list.map(reportRow);
}

function reportsBody() {
  const list = flagsList();
  if (list.length === 0) {
    return html`<p class="mt-3 text-sm text-muted" data-reports-empty>
      ${copy("reports_sheet.empty")}
    </p>`;
  }
  return html`<ul class="mt-2 max-h-[60vh] overflow-y-auto" data-reports-list>
    ${reportItems(list)}
  </ul>`;
}

function closeSheet() {
  flags.closeSheet();
}

/**
 * The Admin's Reports sheet, or nothing while it is closed. The caller renders it inside a watch
 * on flagsActor so the list follows the machine.
 */
export function reportsSheet() {
  if (!flagsSheetOpen()) return nothing;
  return html`<dialog
    class="ui-sheet-dialog"
    aria-label=${copy("reports_sheet.title")}
    ${ref(reportsModal)}
    @close=${closeSheet}
  >
    <div class="justus-sheet ui-sheet">
      <h3 class="text-base font-semibold text-fg">${copy("reports_sheet.title")}</h3>
      ${reportsBody()}
      <div class="mt-4 flex justify-end gap-2">
        <button class="ui-btn-ghost" type="button" data-dismiss @click=${closeSheet}>
          ${copy("invite.close")}
        </button>
      </div>
    </div>
  </dialog>`;
}
