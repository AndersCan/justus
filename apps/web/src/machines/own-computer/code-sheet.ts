import type { ComputerCode } from "@justus/core";
import { isAnswer } from "../../utils/is-answer";
import { codeOf } from "../actor-utils";
import { readId } from "../device-ids/device-ids";
import {
  agreeToCode,
  bringCodeMachine,
  type BringCodePort,
  closeCodeSheet,
  codeRead,
  openCodeSheet,
  refusalRead,
  stopLooking,
  whyRefused,
  wrongLinkRead,
} from "./bring-code-machine";

interface CodeSheetOptions {
  port: BringCodePort;
  /** The code in a link this sheet is for. */
  parse: (text: string) => ComputerCode | undefined;
  /** For a code only a new phone can use: whether this phone has albums or a computer. */
  isInUse?: () => boolean;
}

/** The sheet that brings a computer its code back, and what a person can do in it. */
export function codeSheet(options: CodeSheetOptions) {
  const { port, parse, isInUse } = options;
  const actor = bringCodeMachine.create({ port: { ...port, bring } });

  /** The sheet hears a refusal only while it looks, so the machine is told of it here too. A late answer is none: the code can still work. */
  async function bring(code: ComputerCode) {
    const answer = await port.bring(code);
    const error = codeOf(answer[0]);
    if (answer[0] && isAnswer({ code: error })) {
      actor.send(refusalRead.create({ code, why: whyRefused(error) }));
    }
    return answer;
  }

  /** The link was opened. */
  function follow(code: ComputerCode): void {
    actor.send(codeRead.create({ code, isInUse: isInUse?.() }));
    readAskedId();
  }

  /** Of the identity the backend is given, never of the name beside it. Nobody can agree before it is read. */
  function readAskedId(): void {
    const { asked } = actor.snapshot().context;
    if (asked !== undefined) void readId(asked.computer);
  }

  return {
    actor,
    /** Asks for the ID the sheet waits for again: in Kid mode there is no answer. */
    readAskedId,
    follow,
    open: () => actor.send(openCodeSheet.create()),
    /** Takes what the person pasted. */
    paste(text: string) {
      const code = parse(text);
      if (code === undefined) actor.send(wrongLinkRead.create());
      else follow(code);
    },
    agree: () => actor.send(agreeToCode.create()),
    close: () => actor.send(closeCodeSheet.create()),
    stop: () => actor.send(stopLooking.create()),
  };
}

export type CodeSheet = ReturnType<typeof codeSheet>;
