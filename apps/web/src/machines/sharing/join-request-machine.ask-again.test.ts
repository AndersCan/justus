import { VirtualClock } from "@mantaq/core";
import { onOutput } from "@mantaq/sugar";
import type { AskSummary } from "@justus/core";
import { describe, expect, test } from "vite-plus/test";
import { buildInviteLink as writeInviteLink } from "../../utils/invite-link";
import type { JoinInvite } from "../../utils/invite-link";
import type { Reply } from "../actor-utils";
import { joinRequestMachine, type JoinPort } from "./join-request-machine";

const INVITE: JoinInvite = { code: "a".repeat(64), owner: "b".repeat(64) };
const HINTS = { album: "Holiday", ownerName: "Mallory" };
const LINK = writeInviteLink({ ...HINTS, ...INVITE });
const END = 600_000;
const TIMED = writeInviteLink({ ...HINTS, ...INVITE, expiresAt: END });

function setup(
  options: { port?: JoinPort; asked?: (code: string) => AskSummary | undefined } = {},
) {
  const clock = VirtualClock();
  const actor = joinRequestMachine.create({ clock, ...options });
  onOutput(actor, () => {});
  const send = async (type: string, payload?: unknown) => {
    actor.send({ type, payload } as never);
    await actor.settled();
  };
  return { clock, actor, send };
}

const error = (s: ReturnType<typeof setup>) =>
  (s.actor.snapshot().context as { error: string }).error;

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("#1127 Ask again after a No through a timed link keeps the link end", () => {
  test("the first ask and Ask again both send the link end", async () => {
    const sent: JoinInvite[] = [];
    const s = setup({
      port: { ask: async (invite) => (sent.push(invite), [undefined, {}]) },
    });
    await s.send("openLink", { text: TIMED });
    await s.send("askToJoin");
    await s.send("closeWaiting");
    await s.send("requestAnswered", { code: INVITE.code, answer: "declined" });
    expect(s.actor.state.name).toBe("declinedByAdmin");
    sent.length = 0;
    await s.send("askAgain");
    expect(sent.map((invite) => invite.expiresAt)).toEqual([END]);
  });
});

describe("#1162 an unreadable link opened during a link check leaves no error behind", () => {
  test("the error set during checkingLink does not show on the ask sheet", async () => {
    let resolveCheck: (value: Reply<{ turnedOff: boolean }>) => void = () => {};
    const s = setup({
      port: {
        ask: async () => [undefined, {}],
        checkLink: () => new Promise((resolve) => (resolveCheck = resolve)),
      },
    });
    s.actor.send({ type: "openLink", payload: { text: LINK } } as never);
    await tick();
    expect(s.actor.state.name).toBe("checkingLink");
    s.actor.send({ type: "openLink", payload: { text: "nope" } } as never);
    await tick();
    expect(s.actor.state.name).toBe("checkingLink");
    resolveCheck([undefined, { turnedOff: false }]);
    await tick();
    await tick();
    expect(s.actor.state.name).toBe("decidingToAsk");
    expect(error(s)).toBe("");
  });
});
