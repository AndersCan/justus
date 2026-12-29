import { fileURLToPath } from "node:url";
import { expectAllStatesReached, expectNoDesignErrors, type InspectTarget } from "@mantaq/inspect";
import { expect, test } from "vite-plus/test";
import { answerFriendLinkMachine } from "./answer-friend-link-machine";
import { shareFriendLinkMachine } from "./share-friend-link-machine";

const root = fileURLToPath(new URL(".", import.meta.url));
const link = { secret: "5e".repeat(32), owner: "0a".repeat(32), name: "Anders" };

const designs: InspectTarget[] = [
  {
    machine: answerFriendLinkMachine,
    source: { file: `${root}answer-friend-link-machine.ts`, root },
    payloads: {
      followFriendLink: [{ link }],
      acceptsRead: (["waiting", "friends", "linkOff", "blocked"] as const).map((state) => ({
        accepted: [{ ...link, state }],
      })),
    },
  },
  {
    machine: shareFriendLinkMachine,
    source: { file: `${root}share-friend-link-machine.ts`, root },
  },
];

/** It tries every order of messages: seconds on a busy machine. */
const DESIGN_TIMEOUT_MS = 30_000;

test.each(designs)(
  "has no design errors, and every state can be reached",
  (target) => {
    expect(() => expectNoDesignErrors(target)).not.toThrow();
    expect(() => expectAllStatesReached(target)).not.toThrow();
  },
  DESIGN_TIMEOUT_MS,
);
