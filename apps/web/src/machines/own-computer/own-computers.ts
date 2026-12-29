import type { ComputerCode, ComputersSummary, OwnComputer, Photo } from "@justus/core";
import { onOutput } from "@mantaq/sugar";
import { copy } from "../../copy/copy";
import { gateway } from "../../gateway";
import { isAnswer } from "../../utils/is-answer";
import { askPhone } from "../../kid-mode/ask-phone";
import { kidModeActor } from "../../kid-mode/kid-mode";
import { parseComputerLink } from "../../utils/computer-link";
import { forgetPageChoices } from "../../utils/device-prefs";
import type { ComputerCopy } from "../../utils/holders";
import { isStoreApp } from "../../utils/is-store-app";
import { toast } from "../../views/toast";
import { deletedPhotosTold } from "../deleted-photos/deleted-photos";
import { kidModeTurnedOff } from "../kid-mode-machine";
import {
  addComputerMachine,
  addingRead,
  agreeToComputer,
  closeAddComputer,
  computerCodeRead,
  forgetAdding,
  noComputerCodeRead,
  openAddComputer,
  refusedAfterClose,
  stopAddingComputer,
  whyRefused,
} from "./add-computer-machine";
import {
  computerCodeMachine,
  endCode,
  hideCode,
  ownStandRead,
  showCode,
} from "./computer-code-machine";
import {
  closeComputer,
  computersRead,
  openComputer,
  ownComputersMachine,
} from "./own-computers-machine";

/** The sheet hears a refusal only while it is open, so the machine is told of it here too. A late answer is none: the computer can still be added. */
async function add(code: ComputerCode): Promise<Answer> {
  const answer = await gateway.computers.add(code);
  const [error] = answer;
  if (error && isAnswer(error)) {
    addComputerActor.send(refusedAfterClose.create({ code, why: whyRefused(error) }));
  }
  return answer;
}

export const ownComputersActor = ownComputersMachine.create({});
export const addComputerActor = addComputerMachine.create({
  port: {
    add,
    askPhone: () => askPhone({ isPhoneApp: isStoreApp, confirm: gateway.lock.confirm }),
  },
});
export const computerCodeActor = computerCodeMachine.create({});

export const ownComputers = {
  open: (identity: string) => ownComputersActor.send(openComputer.create({ identity })),
  close: () => ownComputersActor.send(closeComputer.create()),
};

export const addComputer = {
  open: () => addComputerActor.send(openAddComputer.create()),
  /** The link of a computer was opened. */
  follow: (code: ComputerCode) => addComputerActor.send(computerCodeRead.create({ code })),
  /** Takes what the person pasted. */
  paste(text: string) {
    const code = parseComputerLink(text);
    addComputerActor.send(
      code === undefined ? noComputerCodeRead.create() : computerCodeRead.create({ code }),
    );
  },
  agree: () => addComputerActor.send(agreeToComputer.create()),
  close: () => addComputerActor.send(closeAddComputer.create()),
  stop: () => addComputerActor.send(stopAddingComputer.create()),
};

export const computerCode = {
  show: () => computerCodeActor.send(showCode.create()),
  hide: () => computerCodeActor.send(hideCode.create()),
};

type Answer = Awaited<ReturnType<typeof gateway.computers.read>>;

/** Only the answer to the last question counts: an older one can say what was put away since. */
let lastAsked = 0;

/** How long after a read that got no answer the next one follows: the backend can still be starting. */
const READ_AGAIN_MS = 3_000;

/** What the backend answered; undefined when it did not do it, or said nothing in time. */
async function answerTo(question: () => Promise<Answer>): Promise<ComputersSummary | undefined> {
  const answer = await question().catch((error: unknown) => {
    console.error("computers: could not ask", error);
  });
  return answer?.[1] ?? undefined;
}

/** Asks the backend something, and shows how the computers stand after it. False when it was not done. */
async function ask(question: () => Promise<Answer>): Promise<boolean> {
  lastAsked += 1;
  const asked = lastAsked;
  const summary = await answerTo(question);
  if (summary === undefined) {
    // It can have been done all the same, and an answer before this one was not shown.
    if (asked === lastAsked) setTimeout(readOwnComputers, READ_AGAIN_MS);
    return false;
  }
  if (asked === lastAsked) tellMachines(summary);
  return true;
}

function tellMachines(summary: ComputersSummary): void {
  const { adding, owner, code } = summary;
  if (owner?.willStartOver) forgetPageChoices(localStorage);
  ownComputersActor.send(computersRead.create({ summary }));
  addComputerActor.send(addingRead.create({ adding }));
  computerCodeActor.send(ownStandRead.create({ owner, code }));
  void deletedPhotosTold(summary.deletedPhotos ?? 0);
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

/** Whether a computer of this person surely has every photo of their albums. One that is off can lack the last ones. */
export function hasComputerWithEverything(): boolean {
  return computersNow().some((computer) => computer.isOnline && saidItSavedAll(computer));
}

/** Whether a computer of this person said last that it saved everything. One that is off can lack the last ones. */
export function hadComputerWithEverything(): boolean {
  return computersNow().some(saidItSavedAll);
}

function computersNow(): readonly OwnComputer[] {
  return ownComputersActor.snapshot().context.summary?.computers ?? [];
}

function saidItSavedAll(computer: OwnComputer): boolean {
  const { saves } = computer;
  return saves?.photosLeft === 0 && saves.albumsLeft === 0;
}

/** Whether a computer of this person has the photo. Never surely for an original: a computer that cleared it off does not count it as left to save. */
export function computerCopyOf(photo: Pick<Photo, "original">): ComputerCopy {
  if (photo.original === undefined && hasComputerWithEverything()) return "surely";
  return hasOwnComputers() ? "maybe" : "none";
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
    if (forgetAdding.is(output)) void ask(gateway.computers.stopAdding);
  });
  onOutput(computerCodeActor, (output) => {
    if (endCode.is(output)) void ask(gateway.computers.hideCode);
  });
  // The backend tells nothing about computers while Kid mode is on.
  onOutput(kidModeActor, (output) => {
    if (kidModeTurnedOff.is(output)) void readOwnComputers();
  });
  void readOwnComputers();
}
