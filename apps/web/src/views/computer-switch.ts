import { watch } from "@mantaq/lit";
import { html, nothing } from "lit-html";
import { copy, t } from "../copy/copy";
import { folders, foldersActor, foldersViewModel } from "../machines/folders-machine";
import { friendsActor } from "../machines/friends-machine";
import { type ComputerChoice, computerChoice } from "../utils/computer-choice";
import { confirmAction } from "./confirm";
import { SHEET_ROW } from "./friend-sheet";
import { switchTrack } from "./switch-track";

interface ComputerSwitchOptions {
  /** The person on the sheet, by the name their row has. */
  identity: string;
  name: string;
  /** Whether it is on this person's own list of computers: it is in all their albums, and adds nothing to them. */
  isPaired?: boolean;
}

type FoldersSnapshot = ReturnType<typeof foldersActor.snapshot>;

/** What the albums say, or the choice that is being saved now. */
function choiceIn(snapshot: FoldersSnapshot, options: Pick<ComputerSwitchOptions, "identity">) {
  const { identity } = options;
  const { context } = snapshot;
  const { state } = foldersViewModel(snapshot);
  const change = context.pendingChange;
  const isSaving = state === "choosingComputer" && change?.kind === "computer";
  return computerChoice({
    identity,
    albums: [...context.folders, ...context.archived],
    saving: isSaving ? { identity: change.identity } : undefined,
  });
}

/** One computer takes the requests at a time, so choosing another asks first. */
async function turnOn(options: ComputerSwitchOptions) {
  const { identity, name } = options;
  const { other } = choiceIn(foldersActor.snapshot(), { identity });
  if (other) {
    const { friends } = friendsActor.snapshot().context;
    const old = friends[other.identity] ?? (other.name || copy("people.unknown_device"));
    const isSure = await confirmAction({
      title: copy("computer.replace", { name, old }),
      confirmLabel: copy("computer.use", { name }),
      cancelLabel: copy("invite.cancel"),
    });
    if (!isSure) return;
  }
  folders.chooseComputer({ identity, name });
}

function statusText(state: ComputerChoice["state"], options: ComputerSwitchOptions) {
  const { name, isPaired } = options;
  switch (state) {
    case "off":
      // The switch of a paired computer says so itself.
      return isPaired ? nothing : t("computer.what_it_does");
    case "waiting":
      return t("computer.waiting", { name });
    case "ready":
      return isPaired ? t("computer.ready_in_all") : t("computer.ready");
  }
}

/** "This is my computer" on the sheet of somebody who can add photos, and its own words on that of a paired computer: it takes join requests while this phone is off. */
export function computerSwitch(options: ComputerSwitchOptions) {
  const { identity, name, isPaired } = options;
  const label = isPaired ? t("computer.takes_requests") : t("computer.is_mine");
  const following = watch(foldersActor, (snapshot) => {
    const { state } = choiceIn(snapshot, { identity });
    const isOn = state !== "off";
    const checked = isOn ? "true" : "false";
    const ownLine = isOn ? "block" : "";
    function toggle() {
      if (isOn) folders.chooseComputer({ identity: null, name });
      else void turnOn(options);
    }
    return html`<div data-person-computer=${state}>
      <button
        class=${SHEET_ROW}
        type="button"
        role="switch"
        aria-checked=${checked}
        aria-describedby="person-computer-line"
        @click=${toggle}
      >
        <span>${label}</span>
        ${switchTrack(isOn)}
      </button>
      <p
        id="person-computer-line"
        class="pb-3 text-sm text-muted [overflow-wrap:anywhere]"
      >
        <span class=${ownLine} role="status">${statusText(state, options)}</span>
        <span>${t("computer.who_can_see")}</span>
      </p>
    </div>`;
  });
  return html`${following}`;
}
