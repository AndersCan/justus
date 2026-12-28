import { watch } from "@mantaq/lit";
import { nothing, type TemplateResult } from "lit-html";
import { ownComputersActor } from "../../machines/own-computer/own-computers";
import type { ComputerOwner } from "./computer-code-part";

interface UnlessSomebodysOptions {
  instead?: (owner: ComputerOwner) => TemplateResult;
}

/**
 * Draws what starts or joins an album. On somebody's own computer it draws `instead`, or nothing:
 * they do that on their phone, and the computer gets the album from there.
 */
export function unlessSomebodys(draw: () => TemplateResult, options: UnlessSomebodysOptions = {}) {
  return watch(ownComputersActor, ({ context }) => {
    const owner = context.summary?.owner;
    if (owner === undefined) return draw();
    return options.instead === undefined ? nothing : options.instead(owner);
  });
}
