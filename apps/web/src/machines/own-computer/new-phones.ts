import type { NewPhoneSummary } from "@justus/core";
import { onOutput } from "@mantaq/sugar";
import { copy } from "../../copy/copy";
import { gateway, type NewPhoneAnswer } from "../../gateway";
import { askPhone } from "../../kid-mode/ask-phone";
import { kidModeActor } from "../../kid-mode/kid-mode";
import { parseNewPhoneLink } from "../../utils/computer-link";
import { forgetPageChoices } from "../../utils/device-prefs";
import { isStoreApp } from "../../utils/is-store-app";
import { toast } from "../../views/toast";
import { folders, foldersActor } from "../folders-machine";
import { kidModeTurnedOff } from "../kid-mode-machine";
import { sync } from "../sync-machine";
import { readId } from "../device-ids/device-ids";
import { askLast } from "./ask-last";
import { attemptRead, forgetCode, showAlbums } from "./bring-code-machine";
import { codeSheet } from "./code-sheet";
import { hasOwnComputers } from "./own-computers";
import {
  answerLater,
  answerNewPhone,
  openQuestion,
  phonePlaceMachine,
  phonePlaceRead,
  saidNotMine,
} from "./phone-place-machine";
import { shownCode } from "./shown-code";
import { endCode, shownCodeRead } from "./shown-code-machine";

/** On a computer: the code for a new phone. */
export const newPhoneCode = shownCode<NewPhoneSummary>({
  make: () => gateway.newPhone.showCode(),
  tell: tellMachines,
});
export const newPhoneCodeActor = newPhoneCode.actor;
/** On every phone: whether it is its person's phone. */
export const phonePlaceActor = phonePlaceMachine.create({
  port: {
    answer: (said) => gateway.newPhone.answer(said),
    askPhone: () => askPhone({ isPhoneApp: isStoreApp, confirm: gateway.lock.confirm }),
  },
});

/** Whether this phone has albums or a computer: only a new one gets the albums of a lost one. */
function isInUse(): boolean {
  const { folders: shown, archived } = foldersActor.snapshot().context;
  return shown.length + archived.length > 0 || hasOwnComputers();
}

/** On a new phone: bringing the albums of the lost one back. It has nothing to guard yet, so it asks for no unlock. */
export const bringBack = codeSheet({
  port: {
    async bring(code) {
      const [error, summary] = await gateway.newPhone.bring(code);
      return error ? [error, undefined] : [undefined, { attempt: summary.bringing }];
    },
    askPhone: () => Promise.resolve("noScreenLock"),
  },
  parse: parseNewPhoneLink,
  isInUse,
});
export const newPhoneActor = bringBack.actor;

export const newPhoneQuestion = {
  open: () => phonePlaceActor.send(openQuestion.create()),
  later: (asked: Pick<NewPhoneAnswer, "phone">) => phonePlaceActor.send(answerLater.create(asked)),
  answer: (said: NewPhoneAnswer) => phonePlaceActor.send(answerNewPhone.create(said)),
};

/** Whether this is a new phone that can only look at its albums yet. */
function isWaitingToBeTheirs(): boolean {
  return phonePlaceActor.snapshot().context.stand.cameBack?.state === "waiting";
}

type Named = NewPhoneSummary["named"];

/** Whether the phone the computer named last came in since: one that waited already did not use this code. */
function isNewlyNamed(before: Named, after: Named): boolean {
  if (after?.state !== "waiting") return false;
  return before?.state !== "waiting" || before.endsAt !== after.endsAt;
}

function tellMachines(summary: NewPhoneSummary): void {
  const { bringing, code, named, questions, willStartOver } = summary;
  for (const { phone } of questions) void readId(phone);
  bringBack.readAskedId();
  if (willStartOver) forgetPageChoices(localStorage);
  newPhoneActor.send(attemptRead.create({ attempt: bringing }));
  const isUsed = isNewlyNamed(phonePlaceActor.snapshot().context.stand.named, named);
  newPhoneCodeActor.send(shownCodeRead.create({ code, isUsed }));
  const wasWaiting = isWaitingToBeTheirs();
  phonePlaceActor.send(phonePlaceRead.create({ stand: summary }));
  // Its albums are no longer only to look at.
  if (wasWaiting && !isWaitingToBeTheirs()) {
    folders.refresh();
    sync.refresh();
  }
}

const ask = askLast<NewPhoneSummary>({
  read: () => gateway.newPhone.read(),
  tell: tellMachines,
});

/** Reads how the phones stand: at the start, and when the backend says that something about them changed. */
export async function readNewPhone(): Promise<void> {
  await ask(gateway.newPhone.read);
}

/** On a phone that was replaced or refused: the next time Justus opens it deletes everything saved here, or no longer. */
export async function startPhoneOver(options: { isWanted: boolean }): Promise<void> {
  const { isWanted } = options;
  await ask(() => gateway.newPhone.startOver(isWanted));
  // Without an answer it can have been done all the same.
  await readNewPhone();
  const { willStartOver = false } = phonePlaceActor.snapshot().context.stand;
  if (willStartOver === isWanted) return;
  toast(isWanted ? copy("own_computers.couldn_t_start_over") : copy("own_computers.couldn_t_keep"));
}

interface StartOptions {
  /** The albums came back: the app shows them. `person`: the name they had there. */
  showAlbums: (person: string) => void;
}

/** Does what the machines tell the app to do, and shows how the phones stand. */
export function startNewPhones(options: StartOptions): void {
  onOutput(newPhoneActor, (output) => {
    if (forgetCode.is(output)) void ask(gateway.newPhone.stopBringing);
    if (showAlbums.is(output)) options.showAlbums(output.payload.person);
  });
  onOutput(newPhoneCodeActor, (output) => {
    if (endCode.is(output)) void ask(gateway.newPhone.hideCode);
  });
  onOutput(phonePlaceActor, (output) => {
    if (!saidNotMine.is(output)) return;
    const name = output.payload.computer || copy("own_computers.the_computer");
    toast(copy("own_computers.removed", { name }));
  });
  // The backend tells nothing about phones while Kid mode is on.
  onOutput(kidModeActor, (output) => {
    if (kidModeTurnedOff.is(output)) void readNewPhone();
  });
  void readNewPhone();
}
