import { createAwakeWhileSaving } from "../computer-saving/awake-while-saving";
import { keepScreenAwake } from "../../video-encoder/screen-wake";
import { CoreError } from "@ekrooh/bare/core";
import type { ComputersSummary, DownloadProgress, DownloadSpeed } from "@justus/core";
import { onOutput } from "@mantaq/sugar";
import { copy } from "../../copy/copy";
import { gateway } from "../../gateway";
import { askPhone } from "../../kid-mode/ask-phone";
import { isKidMode, kidModeActor } from "../../kid-mode/kid-mode";
import { parseComputerLink } from "../../utils/computer-link";
import { forgetPageChoices } from "../../utils/device-prefs";
import { isStoreApp } from "../../utils/is-store-app";
import { toast } from "../../views/toast";
import { deletedPhotosTold } from "../deleted-photos/deleted-photos";
import { kidModeTurnedOff } from "../kid-mode-machine";
import type { Reply } from "../actor-utils";
import { readId } from "../device-ids/device-ids";
import { friends } from "../friends-machine";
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
import { albumsCame, endCode, shownCodeRead } from "./shown-code-machine";
import {
  computersWatchMachine,
  pageHidden,
  pageShown,
  type SentTo,
} from "../computer-saving/computers-watch-machine";
import { savingStage } from "../computer-saving/saving-count";
import {
  albumSpeedSeen,
  fileSeen,
  savingFileMachine,
} from "../computer-saving/saving-file-machine";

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
  open(identity: string): void {
    void readId(identity);
    ownComputersActor.send(openComputer.create({ identity }));
  },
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
  const isBackup = summary?.owner !== undefined || summary?.isComputer === true;
  if (summary === undefined || isBackup) return false;
  return summary.computers.some((computer) => computer.isOnline);
}

const awakeWhileSaving = createAwakeWhileSaving({
  keepScreenAwake: () => keepScreenAwake({ wakeLock: navigator.wakeLock, page: document }),
});

let deletedTold: number | undefined;
/** What the page shows now, as text. */
let lastTold = "";

interface TellOptions {
  isRepeated?: boolean;
}

/** What the pages compare: one that got no answer is asked for again each time the computers are read. */
function readIds(summary: ComputersSummary): void {
  const { isComputer, canShowCode, owner } = summary;
  const showsOwnId = isComputer || canShowCode === true || owner !== undefined;
  if (showsOwnId) void friends.readOwnId();
  if (owner !== undefined) void readId(owner.identity);
  addComputer.readAskedId();
}

function tellMachines(summary: ComputersSummary, options: TellOptions = {}): void {
  readIds(summary);
  const told = JSON.stringify(summary);
  // The page asks each second: when nothing changed, nothing is drawn again.
  if (options.isRepeated && told === lastTold) return;
  lastTold = told;
  const { adding, owner, code } = summary;
  if (owner?.willStartOver) forgetPageChoices(localStorage);
  ownComputersActor.send(computersRead.create({ summary }));
  awakeWhileSaving.read(summary);
  for (const listener of computersListeners) listener();
  addComputerActor.send(attemptRead.create({ attempt: adding }));
  // A computer that is somebody's shows no code.
  const isUsed = owner !== undefined;
  computerCodeActor.send(shownCodeRead.create({ code: isUsed ? undefined : code, isUsed }));
  // Until then its steps show: a page can be opened long after.
  if (savingStage(summary.saving) !== "getting") computerCodeActor.send(albumsCame.create());
  const { deletedPhotos = 0 } = summary;
  // The list of them is read whole.
  if (options.isRepeated && deletedPhotos === deletedTold) return;
  deletedTold = deletedPhotos;
  void deletedPhotosTold(deletedPhotos);
}

function isPageShown(): boolean {
  return currentPage()?.route === "computers" && document.visibilityState === "visible";
}

/** On somebody's computer: how many photos it still has to save. */
function photosLeftHere(): number | undefined {
  return ownComputersActor.snapshot().context.summary?.saving?.photosLeft;
}

/** While the page is on screen: reads the computers again, and answers what this device sent to each. */
async function readForPage(): Promise<Reply<readonly SentTo[]>> {
  let answer: Reply<ComputersSummary> | undefined;
  const hadLeft = photosLeftHere();
  async function read(): Promise<Reply<ComputersSummary>> {
    answer = await gateway.computers.read();
    return answer;
  }
  await ask(read, { isRepeated: true });
  // The bar makes place for the count of what is here. It is counted whole, so not each second.
  if (hadLeft !== 0 && photosLeftHere() === 0) void readActivity();
  if (answer === undefined) return [new CoreError("UNKNOWN", "no answer"), undefined];
  return answer[0] ? [answer[0], undefined] : [undefined, answer[1].computers];
}

/** Asks each second how far the computers are, while their page shows. */
export const computersWatchActor = computersWatchMachine.create({ port: { read: readForPage } });

/** On somebody's computer: what it saves now. */
export const savingFileActor = savingFileMachine.create({});

/** The backend said how far a file is that comes to this device, of any album. */
export function fileComes(progress: DownloadProgress): void {
  if (isPersonsComputer()) savingFileActor.send(fileSeen.create({ progress }));
}

/** The backend said how fast an album comes to this device. */
export function albumComes(speed: DownloadSpeed): void {
  if (isPersonsComputer()) savingFileActor.send(albumSpeedSeen.create({ speed }));
}

let lastActivityAsk = 0;

/**
 * On somebody's computer, while the page that shows it is on screen: what the computer did. The backend says that
 * something about the computers changed when there is more. An answer to an older question is left out.
 */
async function readActivity(): Promise<void> {
  if (!isPageShown() || !isPersonsComputer()) return;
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
  void readActivity();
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

/** Whether Justus runs on a computer here. On a phone that was added as one it is false. */
export function isOnComputer(): boolean {
  return ownComputersActor.snapshot().context.summary?.isComputer === true;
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
  function pageMayShow(): void {
    computersWatchActor.send(isPageShown() ? pageShown.create() : pageHidden.create());
    void readActivity();
  }
  pageMayShow();
  onPageChange(pageMayShow);
  document.addEventListener("visibilitychange", pageMayShow);
  // The backend tells nothing about computers while Kid mode is on.
  kidModeActor.on("change", {
    fn: () => {
      if (isKidMode()) awakeWhileSaving.stop();
    },
  });
  onOutput(kidModeActor, (output) => {
    if (kidModeTurnedOff.is(output)) void readOwnComputers();
  });
  void readOwnComputers();
}
