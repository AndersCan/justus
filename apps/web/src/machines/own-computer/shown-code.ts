import type { ShownComputerCode } from "@justus/core";
import type { Reply } from "../actor-utils";
import { hideCode, showCode, shownCodeMachine } from "./shown-code-machine";

interface ShownCodeOptions<Summary> {
  /** Asks the backend for a code. */
  make: () => Promise<Reply<Summary>>;
  /** Shows how things stand. */
  tell: (summary: Summary) => void;
}

/** A code this computer shows, and what somebody at the computer can do with it. */
export function shownCode<Summary extends { code?: ShownComputerCode }>(
  options: ShownCodeOptions<Summary>,
) {
  const { make, tell } = options;

  /** The answer can also say that the computer became somebody's, or that a phone came: the page says so at once. */
  async function makeCode(): Promise<Reply<Summary>> {
    const answer = await make();
    if (!answer[0]) tell(answer[1]);
    return answer;
  }

  const actor = shownCodeMachine.create({ port: { showCode: makeCode } });
  return {
    actor,
    show: () => actor.send(showCode.create()),
    hide: () => actor.send(hideCode.create()),
  };
}

export type ShownCode = ReturnType<typeof shownCode>;
