import type { ComputerCode, ComputerProgress, OwnComputer } from "@justus/core";
import { watch } from "@mantaq/lit";
import { html, nothing, type TemplateResult } from "lit-html";
import { copy, t } from "../../copy/copy";
import { galleryActor } from "../../machines/gallery-machine";
import { addComputer, ownComputersActor } from "../../machines/own-computer/own-computers";
import { computerIn } from "../../machines/own-computer/own-computers-machine";
import { savesOf } from "../../machines/computer-saving/saving-count";
import { needsUpdate } from "../../machines/own-computer/album-on-computer";
import { parseComputerLink } from "../../utils/computer-link";
import { type AddStage, stepsOnPhone } from "../computer-saving/add-steps";
import { sendingBar } from "../computer-saving/sending-bar";
import { computerNameIn, drawCodeSheet } from "./code-sheet";

interface LineUnderOptions {
  name: string;
}

/** Under the steps, while more is to come or to do. */
function lineUnder(stage: AddStage, options: LineUnderOptions) {
  const { name } = options;
  if (stage === "done") return nothing;
  const words =
    stage === "added" ? t("own_computers.update_to_see", { name }) : t("own_computers.saving_now");
  return html`<p class="mt-3 text-sm text-muted">${words}</p>`;
}

interface StageOptions {
  saves: ComputerProgress | undefined;
}

/** How far a computer that was added is. */
function stageOf(computer: OwnComputer | undefined, options: StageOptions): AddStage {
  const { saves } = options;
  if (saves !== undefined) return saves.photosLeft + saves.albumsLeft === 0 ? "done" : "getting";
  // Its count got to 0, but its version can't say of which photos that is.
  return computer !== undefined && needsUpdate(computer) ? "added" : "getting";
}

/** The steps of a computer that was added: they go on while the sheet is open. */
function savingSteps(code: ComputerCode): TemplateResult {
  const steps = watch(ownComputersActor, ({ context }) =>
    watch(galleryActor, ({ context: { hasList, photos } }) => {
      const computer = computerIn(context, { identity: code.computer });
      const listed = hasList ? photos : undefined;
      const saves = computer && savesOf(computer, { photos: listed });
      const bar = computer && sendingBar(computer, { photos: listed });
      const stage = stageOf(computer, { saves });
      const name = computerNameIn(code);
      return html`${stepsOnPhone(name, { stage })}
        ${bar && html`<div class="mt-3">${bar}</div>`}
        ${lineUnder(stage, { name })}`;
    }),
  );
  return html`${steps}`;
}

/** The sheet that adds a computer. */
export const addComputerSheet = drawCodeSheet({
  codes: addComputer,
  title: () => copy("own_computers.add"),
  how: () => t("own_computers.how_to_scan"),
  notALink: () => t("own_computers.not_a_link"),
  isLink: (text) => parseComputerLink(text) !== undefined,
  question: (name) => copy("own_computers.add_question", { name }),
  effect: () => t("own_computers.it_can_open_everything"),
  agree: (name) => t("own_computers.add_name", { name }),
  found: (name) => stepsOnPhone(name, { stage: "adding" }),
  // The steps go on from what the sheet showed, and say that it is added.
  worked: () => copy("own_computers.add"),
  next: savingSteps,
  couldNot: (name) => copy("own_computers.couldn_t_add", { name }),
  used: () => t("own_computers.code_used"),
});
