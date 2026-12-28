import { fileURLToPath } from "node:url";
import { expectAllStatesReached, expectNoDesignErrors, type InspectTarget } from "@mantaq/inspect";
import { expect, test } from "vite-plus/test";
import { answerFriendLinkMachine } from "./answer-friend-link-machine";
import { shareFriendLinkMachine } from "./share-friend-link-machine";

const root = fileURLToPath(new URL(".", import.meta.url));

const designs: [file: string, machine: InspectTarget["machine"]][] = [
  ["answer-friend-link-machine.ts", answerFriendLinkMachine],
  ["share-friend-link-machine.ts", shareFriendLinkMachine],
];

test.each(designs)("%s has no design errors, and every state can be reached", (file, machine) => {
  const target: InspectTarget = { machine, source: { file: `${root}${file}`, root } };
  expect(() => expectNoDesignErrors(target)).not.toThrow();
  expect(() => expectAllStatesReached(target)).not.toThrow();
});
