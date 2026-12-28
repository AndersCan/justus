import { fileURLToPath } from "node:url";
import { expectAllStatesReached, expectNoDesignErrors, type InspectTarget } from "@mantaq/inspect";
import { expect, test } from "vite-plus/test";
import { addComputerMachine } from "./add-computer-machine";
import { computerAlbumMachine } from "./computer-album-machine";
import { computerCodeMachine } from "./computer-code-machine";
import { newPhoneMachine } from "./new-phone-machine";
import { personDevicesMachine } from "./person-devices-machine";
import { shutOutComputerMachine } from "./shut-out-computer-machine";

const root = fileURLToPath(new URL(".", import.meta.url));

const designs: [file: string, machine: InspectTarget["machine"]][] = [
  ["add-computer-machine.ts", addComputerMachine],
  ["computer-album-machine.ts", computerAlbumMachine],
  ["computer-code-machine.ts", computerCodeMachine],
  ["new-phone-machine.ts", newPhoneMachine],
  ["person-devices-machine.ts", personDevicesMachine],
  ["shut-out-computer-machine.ts", shutOutComputerMachine],
];

test.each(designs)("%s has no design errors, and every state can be reached", (file, machine) => {
  const target: InspectTarget = { machine, source: { file: `${root}${file}`, root } };
  expect(() => expectNoDesignErrors(target)).not.toThrow();
  expect(() => expectAllStatesReached(target)).not.toThrow();
});
