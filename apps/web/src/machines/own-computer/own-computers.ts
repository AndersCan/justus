import type { ComputersSummary } from "@justus/core";
import { onOutput } from "@mantaq/sugar";
import { copy } from "../../copy/copy";
import { gateway } from "../../gateway";
import { askPhone } from "../../kid-mode/ask-phone";
import { kidModeActor } from "../../kid-mode/kid-mode";
import { parseComputerLink } from "../../utils/computer-link";
import { forgetPageChoices } from "../../utils/device-prefs";
import { isStoreApp } from "../../utils/is-store-app";
import { toast } from "../../views/toast";
import { deletedPhotosTold } from "../deleted-photos/deleted-photos";
import { kidModeTurnedOff } from "../kid-mode-machine";
import { askLast } from "./ask-last";
import { addsComputer, attemptRead, forgetCode } from "./bring-code-machine";
import { codeSheet } from "./code-sheet";
import { currentPage, onPageChange } from "../router-machine";
import {
  activityRead,
  closeComputer,
  computersRead,
  openComputer,
  ownComputersMachine,
} from "./own-computers-machine";
import { shownCode } from "./shown-code";
import { endCode, shownCodeRead } from "./shown-code-machine";

export const ownComputersActor = ownComputersMachine.create({});
export const addComputer = codeSheet({
  port: {
    ...addsComputer,
    askPhone: () => askPhone({ isPhoneApp: isStoreApp, confirm: gateway.lock.confirm }),
  },
  parse: parseComputerLink,
});
export const addComputerActor = addComputer.actor;
/** On a computer that is nobody's: the code for the phone of its person. */
export const computerCode = shownCode<ComputersSummary>({
  make: () => gateway.computers.showCode(),
  tell: tellMachines,
});
export const computerCodeActor = computerCode.actor;

export const ownComputers = {
  open: (identity: string) => ownComputersActor.send(openComputer.create({ identity })),
  close: () => ownComputersActor.send(closeComputer.create()),
};

const ask = askLast<ComputersSummary>({
  read: () => gateway.computers.read(),
  tell: tellMachines,
});

const computersListeners = new Set<() => void>();

/** Calls back after each read of this person's computers, so a waiting video can tell whether one is connected now. */
export function onOwnComputersRead(listener: () => void): () => void {
  computersListeners.add(listener);
  return () => void computersListeners.delete(listener);
}

/**
 * Whether one of this person's other computers is connected now. A computer lists itself as online and cannot tell its own
 * entry from the others, so on a computer none counts.
 */
export function isOwnComputerOnline(): boolean {
  const { summary } = ownComputersActor.snapshot().context;
  if (summary === undefined || summary.isComputer) return false;
  return summary.computers.some((computer) => computer.isOnline);
}

function tellMachines(summary: ComputersSummary): void {
  const { adding, owner, code } = summary;
  if (owner?.willStartOver) forgetPageChoices(localStorage);
  ownComputersActor.send(computersRead.create({ summary }));
  for (const listener of computersListeners) listener();
  addComputerActor.send(attemptRead.create({ attempt: adding }));
  // A computer that is somebody's shows no code.
  const isUsed = owner !== undefined;
  computerCodeActor.send(shownCodeRead.create({ code: isUsed ? undefined : code, isUsed }));
  void deletedPhotosTold(summary.deletedPhotos ?? 0);
  void readActivity();
}

let lastActivityAsk = 0;

/**
 * On somebody's computer, while the page that shows it is on screen: what the computer did. The backend says that
 * something about the computers changed when there is more. An answer to an older question is left out.
 */
async function readActivity(): Promise<void> {
  const isShown = currentPage()?.route === "computers" && document.visibilityState === "visible";
  if (!isShown || !isPersonsComputer()) return;
  lastActivityAsk += 1;
  const asked = lastActivityAsk;
  const [error, answer] = await gateway.computers.activity();
  // What was shown stays: the next change asks again.
  if (error || asked !== lastActivityAsk) return;
  ownComputersActor.send(activityRead.create(answer));
}

/** Reads the person's computers: at the start, and when the backend says that something about them changed. */
export async function readOwnComputers(): Promise<void> {
  await ask(gateway.computers.read);
}

/** The albums changed: a computer of this person can have more to save. */
export function albumsChanged(): void {
  const { summary } = ownComputersActor.snapshot().context;
  if (summary !== undefined && summary.computers.length > 0) void readOwnComputers();
}

interface NamedComputer {
  identity: string;
  name: string;
}

export async function renameComputer(computer: NamedComputer): Promise<void> {
  const isDone = await ask(() => gateway.computers.rename(computer));
  if (!isDone) toast(copy("own_computers.couldn_t_rename"));
}

/** The computer gets nothing more. The sheet closes once it is gone from the list. */
export async function shutOutComputer(computer: NamedComputer): Promise<void> {
  const { identity, name } = computer;
  const isDone = await ask(() => gateway.computers.shutOut(identity));
  toast(
    isDone
      ? copy("own_computers.removed", { name })
      : copy("own_computers.couldn_t_remove", { name }),
  );
}

/** Whether this is a person's computer: what happens in their albums, their phone tells them. */
export function isPersonsComputer(): boolean {
  return ownComputersActor.snapshot().context.summary?.owner !== undefined;
}

/** Whether this phone has a computer, or is one: then it is no new phone. */
export function hasOwnComputers(): boolean {
  const { summary } = ownComputersActor.snapshot().context;
  return summary !== undefined && (summary.owner !== undefined || summary.computers.length > 0);
}

/** Whether somebody asked to start this computer over. */
function willStartOver(): boolean {
  return ownComputersActor.snapshot().context.summary?.owner?.willStartOver === true;
}

/** On somebody's computer: the next time Justus opens it deletes everything saved here, or no longer. */
export async function startOver(options: { isWanted: boolean }): Promise<void> {
  const { isWanted } = options;
  const isDone = await ask(() => gateway.computers.startOver(isWanted));
  if (isDone) return;
  // Without an answer it can have been done all the same.
  await readOwnComputers();
  if (willStartOver() === isWanted) return;
  toast(isWanted ? copy("own_computers.couldn_t_start_over") : copy("own_computers.couldn_t_keep"));
}

/** Does what the machines tell the app to do, and shows how the computers stand. */
export function startOwnComputers(): void {
  onOutput(addComputerActor, (output) => {
    if (forgetCode.is(output)) void ask(gateway.computers.stopAdding);
  });
  onOutput(computerCodeActor, (output) => {
    if (endCode.is(output)) void ask(gateway.computers.hideCode);
  });
  onPageChange(() => void readActivity());
  document.addEventListener("visibilitychange", () => void readActivity());
  // The backend tells nothing about computers while Kid mode is on.
  onOutput(kidModeActor, (output) => {
    if (kidModeTurnedOff.is(output)) void readOwnComputers();
  });
  void readOwnComputers();
}
