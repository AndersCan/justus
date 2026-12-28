import { fileURLToPath } from "node:url";
import { expectAllStatesReached, expectNoDesignErrors, type InspectTarget } from "@mantaq/inspect";
import { expect, test } from "vite-plus/test";
import { addComputerMachine } from "./add-computer-machine";
import { computerCodeMachine } from "./computer-code-machine";
import { newPhoneMachine } from "./new-phone-machine";
import { ownComputersMachine } from "./own-computers-machine";
import { personDevicesMachine } from "./person-devices-machine";
import { shutOutComputerMachine } from "./shut-out-computer-machine";

const root = fileURLToPath(new URL(".", import.meta.url));

const code = { secret: "c0".repeat(32), computer: "0c".repeat(32), name: "Home Mac" };
const owner = { identity: "0a".repeat(32), name: "Anders", isShutOut: false };
const homeMac = { identity: code.computer, name: code.name, isOnline: true };

type Design = [
  file: string,
  machine: InspectTarget["machine"],
  payloads?: InspectTarget["payloads"],
];

const designs: Design[] = [
  [
    "add-computer-machine.ts",
    addComputerMachine,
    {
      computerCodeRead: [{ code }],
      addingRead: (["reaching", "added", "tooOld"] as const).map((state) => ({
        adding: { ...code, state },
      })),
    },
  ],
  [
    "computer-code-machine.ts",
    computerCodeMachine,
    {
      ownStandRead: [
        {},
        { code },
        { owner },
        { owner: { ...owner, isShutOut: true } },
        { owner: { ...owner, willStartOver: true } },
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
  ["new-phone-machine.ts", newPhoneMachine],
  ["person-devices-machine.ts", personDevicesMachine],
  ["shut-out-computer-machine.ts", shutOutComputerMachine],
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
