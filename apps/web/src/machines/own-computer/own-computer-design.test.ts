import { fileURLToPath } from "node:url";
import { expectAllStatesReached, expectNoDesignErrors, type InspectTarget } from "@mantaq/inspect";
import { expect, test } from "vite-plus/test";
import { bringCodeMachine } from "./bring-code-machine";
import { ownComputersMachine } from "./own-computers-machine";
import { phonePlaceMachine } from "./phone-place-machine";
import { shownCodeMachine } from "./shown-code-machine";

const root = fileURLToPath(new URL(".", import.meta.url));

const code = { secret: "c0".repeat(32), computer: "0c".repeat(32), name: "Home Mac" };
const question = { phone: "0b".repeat(32), computer: code.name, isFollowed: false };
const homeMac = { identity: code.computer, name: code.name, isOnline: true };

type Design = [
  file: string,
  machine: InspectTarget["machine"],
  payloads?: InspectTarget["payloads"],
];

const designs: Design[] = [
  [
    "bring-code-machine.ts",
    bringCodeMachine,
    {
      codeRead: [{ code }],
      attemptRead: (["reaching", "came", "tooOld"] as const).map((state) => ({
        attempt: { ...code, state },
      })),
    },
  ],
  [
    "shown-code-machine.ts",
    shownCodeMachine,
    {
      shownCodeRead: [
        {},
        { code: { ...code, endsAt: 1 } },
        { code: { ...code, endsAt: 1, isFound: true } },
        { isUsed: true },
      ],
    },
  ],
  [
    "own-computers-machine.ts",
    ownComputersMachine,
    {
      computersRead: [{ summary: { isComputer: false, computers: [homeMac] } }],
      openComputer: [{ identity: code.computer }],
    },
  ],
  [
    "phone-place-machine.ts",
    phonePlaceMachine,
    {
      phonePlaceRead: [
        { stand: { questions: [] } },
        { stand: { questions: [question] } },
        { stand: { questions: [], isMoved: true } },
        { stand: { questions: [], cameBack: { computer: code.name, state: "refused" } } },
      ],
      answerNewPhone: [
        { phone: question.phone, isMine: true },
        { phone: question.phone, isMine: false },
      ],
      answerLater: [{ phone: question.phone }],
    },
  ],
];

/** It tries every order of messages: seconds on a busy machine. */
const DESIGN_TIMEOUT_MS = 30_000;

test.each(designs)(
  "%s has no design errors, and every state can be reached",
  (file, machine, payloads) => {
    const source = { file: `${root}${file}`, root };
    const target: InspectTarget = { machine, source, ...(payloads ? { payloads } : {}) };
    expect(() => expectNoDesignErrors(target)).not.toThrow();
    expect(() => expectAllStatesReached(target)).not.toThrow();
  },
  DESIGN_TIMEOUT_MS,
);
