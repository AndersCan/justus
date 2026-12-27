import { watch } from "@mantaq/lit";
import { html } from "lit-html";
import { t } from "../copy/copy";
import { folders, foldersActor, foldersViewModel } from "../machines/folders-machine";
import { SHEET_ROW } from "./friend-sheet";
import { switchTrack } from "./switch-track";

interface MayTakeOutSwitchOptions {
  /** The album whose setting this is. */
  folderId: string;
  /** The person on the sheet, by the identity their row has. */
  identity: string;
  name: string;
}

type FoldersSnapshot = ReturnType<typeof foldersActor.snapshot>;

/** Whether the person may take photos out: the value being saved now, or what the album says. */
function allowedIn(snapshot: FoldersSnapshot, options: MayTakeOutSwitchOptions) {
  const { folderId, identity } = options;
  const { context } = snapshot;
  const { state } = foldersViewModel(snapshot);
  const change = context.pendingChange;
  const isSaving =
    state === "savingMayTakeOut" &&
    change?.kind === "mayTakeOut" &&
    change.folderId === folderId &&
    change.identity === identity;
  if (isSaving) return change.allowed;
  const folder = [...context.folders, ...context.archived].find((f) => f.id === folderId);
  return !(folder?.staysFor ?? []).includes(identity);
}

/** "Can take photos out of Justus" on the sheet of someone else in the album. It flips at once, without a question. */
export function mayTakeOutSwitch(options: MayTakeOutSwitchOptions) {
  const { folderId, identity, name } = options;
  const following = watch(foldersActor, (snapshot) => {
    const isOn = allowedIn(snapshot, options);
    const checked = isOn ? "true" : "false";
    function toggle() {
      folders.setMayTakeOut({ folderId, identity, name, allowed: !isOn });
    }
    return html`<div data-person-take-out=${isOn ? "on" : "off"}>
      <button
        class=${SHEET_ROW}
        type="button"
        role="switch"
        aria-checked=${checked}
        aria-describedby="person-take-out-line"
        @click=${toggle}
      >
        <span>${t("take_out.is_allowed")}</span>
        ${switchTrack(isOn)}
      </button>
      <p
        id="person-take-out-line"
        class="pb-3 text-sm text-muted [overflow-wrap:anywhere]"
      >
        <span>${t("take_out.what_it_does")}</span>
      </p>
    </div>`;
  });
  return html`${following}`;
}
