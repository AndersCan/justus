import { copy, t } from "../../copy/copy";
import { addComputer } from "../../machines/own-computer/own-computers";
import { parseComputerLink } from "../../utils/computer-link";
import { drawCodeSheet } from "./code-sheet";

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
  worked: (name) => copy("own_computers.is_added", { name }),
  next: () => t("own_computers.saving_now"),
  couldNot: (name) => copy("own_computers.couldn_t_add", { name }),
  used: () => t("own_computers.code_used"),
});
