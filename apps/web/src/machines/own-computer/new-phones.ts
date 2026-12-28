import type { ComputerCode, NewPhoneSummary } from "@justus/core";
import { onOutput } from "@mantaq/sugar";
import { copy } from "../../copy/copy";
import { gateway } from "../../gateway";
import { isAnswer } from "../../utils/is-answer";
import { askPhone } from "../../kid-mode/ask-phone";
import { kidModeActor } from "../../kid-mode/kid-mode";
import { parseNewPhoneLink } from "../../utils/computer-link";
import { forgetPageChoices } from "../../utils/device-prefs";
import { isStoreApp } from "../../utils/is-store-app";
import { toast } from "../../views/toast";
import { folders, foldersActor } from "../folders-machine";
import { kidModeTurnedOff } from "../kid-mode-machine";
import { sync } from "../sync-machine";
import {
  endNewPhoneCode,
  hideNewPhoneCode,
  newPhoneCodeMachine,
  newPhoneStandRead,
  showNewPhoneCode,
} from "./new-phone-code-machine";
import {
  agreeToNewPhone,
  bringingRead,
  closeNewPhone,
  forgetBringing,
  newPhoneCodeRead,
  newPhoneMachine,
  noNewPhoneCodeRead,
  notBroughtAfterClose,
  openNewPhone,
  showAlbums,
  stopBringing,
  whyNotBrought,
} from "./new-phone-machine";
import { hasOwnComputers } from "./own-computers";
import {
  answerLater,
  answerNewPhone,
  openQuestion,
  phonePlaceMachine,
  phonePlaceRead,
  saidNotMine,
} from "./phone-place-machine";

/** The sheet hears a refusal only while it is open, so the machine is told of it here too. A late answer is none: the albums can still come. */
async function bring(code: ComputerCode): Promise<Answer> {
  const answer = await gateway.newPhone.bring(code);
  const [error] = answer;
  if (error && isAnswer(error)) {
    newPhoneActor.send(notBroughtAfterClose.create({ code, why: whyNotBrought(error) }));
  }
  return answer;
}

/** On a new phone: bringing the albums of the lost one back. */
export const newPhoneActor = newPhoneMachine.create({ port: { bring } });
/** On a computer: the code for a new phone. */
export const newPhoneCodeActor = newPhoneCodeMachine.create({ port: gateway.newPhone });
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

function codeRead(code: ComputerCode): void {
  newPhoneActor.send(newPhoneCodeRead.create({ code, isInUse: isInUse() }));
}

export const bringBack = {
  open: () => newPhoneActor.send(openNewPhone.create()),
  /** The link a computer shows for a new phone was opened. */
  follow: codeRead,
  /** Takes what the person pasted. */
  paste(text: string) {
    const code = parseNewPhoneLink(text);
    if (code === undefined) newPhoneActor.send(noNewPhoneCodeRead.create());
    else codeRead(code);
  },
  agree: () => newPhoneActor.send(agreeToNewPhone.create()),
  close: () => newPhoneActor.send(closeNewPhone.create()),
  stop: () => newPhoneActor.send(stopBringing.create()),
};

export const newPhoneCode = {
  show: () => newPhoneCodeActor.send(showNewPhoneCode.create()),
  hide: () => newPhoneCodeActor.send(hideNewPhoneCode.create()),
};

export const newPhoneQuestion = {
  open: () => phonePlaceActor.send(openQuestion.create()),
  later: () => phonePlaceActor.send(answerLater.create()),
  yes: () => phonePlaceActor.send(answerNewPhone.create({ isMine: true })),
  no: () => phonePlaceActor.send(answerNewPhone.create({ isMine: false })),
};

type Answer = Awaited<ReturnType<typeof gateway.newPhone.read>>;

/** Only the answer to the last question counts: an older one can say what was put away since. */
let lastAsked = 0;

/** How long after a read that got no answer the next one follows: the backend can still be starting. */
const READ_AGAIN_MS = 3_000;

/** Whether this is a new phone that can only look at its albums yet. */
function isWaitingToBeTheirs(): boolean {
  return phonePlaceActor.snapshot().context.stand.cameBack?.state === "waiting";
}

function tellMachines(summary: NewPhoneSummary): void {
  const { bringing, code, named, willStartOver } = summary;
  if (willStartOver) forgetPageChoices(localStorage);
  newPhoneActor.send(bringingRead.create({ bringing }));
  newPhoneCodeActor.send(newPhoneStandRead.create({ code, named }));
  const wasWaiting = isWaitingToBeTheirs();
  phonePlaceActor.send(phonePlaceRead.create({ stand: summary }));
  // Its albums are no longer only to look at.
  if (wasWaiting && !isWaitingToBeTheirs()) {
    folders.refresh();
    sync.refresh();
  }
}

/** Asks the backend something, and shows how the phones stand after it. */
async function ask(question: () => Promise<Answer>): Promise<void> {
  lastAsked += 1;
  const asked = lastAsked;
  const answer = await question().catch((error: unknown) => {
    console.error("new phone: could not ask", error);
  });
  if (asked !== lastAsked) return;
  const summary = answer?.[1];
  if (summary) tellMachines(summary);
  else setTimeout(readNewPhone, READ_AGAIN_MS);
}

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
    if (forgetBringing.is(output)) void ask(gateway.newPhone.stopBringing);
    if (showAlbums.is(output)) options.showAlbums(output.payload.person);
  });
  onOutput(newPhoneCodeActor, (output) => {
    if (endNewPhoneCode.is(output)) void ask(gateway.newPhone.hideCode);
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
