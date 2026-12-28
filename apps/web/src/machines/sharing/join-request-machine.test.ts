import { VirtualClock } from "@mantaq/core";
import { onOutput } from "@mantaq/sugar";
import { createDriver } from "@mantaq/inspect/drive";
import { expectNoDesignErrors, inspect, missedReach } from "@mantaq/inspect";
import { recordRuns } from "@mantaq/inspect/record";
import type { VizJson, VizRun } from "@mantaq/viz";
import type { KeepAllChoice } from "@justus/core";
import { describe, expect, test } from "vite-plus/test";
import { buildInviteLink as writeInviteLink } from "../../utils/invite-link";
import type { JoinInvite, LinkHints } from "../../utils/invite-link";
import {
  EXPIRED_LINK,
  GARBLED_LINK,
  SEND_FAILED,
  joinRequestMachine,
  oldLinkMessage,
  type AskSummary,
  type JoinPort,
  type Known,
} from "./join-request-machine";

/** The names typed into the link: the app must never show them; only the album name is kept, to compare. */
const HINTS = { album: "Holiday", ownerName: "Mallory" };
const INVITE: JoinInvite = { code: "a".repeat(64), owner: "b".repeat(64) };
/** A link carrying the edited names, unless a test says otherwise. */
const buildInviteLink = (invite: JoinInvite & Partial<LinkHints>) =>
  writeInviteLink({ ...HINTS, ...invite });
const LINK = buildInviteLink(INVITE);
/** What the open screen holds when this phone has heard no names. */
const ROW_UNNAMED = { ...INVITE, album: "", ownerName: "" };
const UNNAMED = { ...INVITE, album: "", ownerName: "", linkAlbum: HINTS.album };
/** What it holds once this phone has an ask from the Admin's phone. */
/** The invite a link opened: its album name is kept to compare, nothing else. */
const LINKED = { ...INVITE, linkAlbum: HINTS.album };
const ROW_NAMED = { ...INVITE, album: "Spain 2026", ownerName: "Ada" };
const NAMED = { ...INVITE, album: "Spain 2026", ownerName: "Ada", linkAlbum: HINTS.album };

function setup(
  options: {
    port?: JoinPort;
    known?: Known | ((invite: JoinInvite) => Known);
    asked?: (code: string) => AskSummary | undefined;
  } = {},
) {
  const clock = VirtualClock();
  const actor = joinRequestMachine.create({ clock, ...options });
  const outputs: { type: string; payload?: unknown }[] = [];
  onOutput(actor, (e) =>
    outputs.push({ type: e.type, payload: (e as { payload?: unknown }).payload }),
  );
  const send = async (type: string, payload?: unknown) => {
    actor.send({ type, payload } as never);
    await actor.settled();
  };
  return { clock, actor, outputs, send };
}

type Setup = ReturnType<typeof setup>;
const payload = (s: Setup) => s.actor.snapshot().payload;
/** Why the stopped-link screen says the link stopped, "noReason" when it has none; the state's name when it is another screen. */
function stoppedWhy(actor: Pick<Setup["actor"], "snapshot">): string {
  const { path, payload: shown } = actor.snapshot();
  return path[0] === "linkStopped"
    ? ((shown as { why?: string }).why ?? "noReason")
    : String(path[0]);
}
const error = (s: Setup) => (s.actor.snapshot().context as { error: string }).error;

async function waitingSetup(options: Parameters<typeof setup>[0] = {}) {
  const s = setup(options);
  await s.send("openLink", { text: LINK });
  await s.send("askToJoin");
  return s;
}

describe("openLink", () => {
  test("a new link asks 'Ask to join?'", async () => {
    const s = setup();
    await s.send("openLink", { text: `join us ${LINK} thanks` });
    expect(s.actor.state.name).toBe("decidingToAsk");
    expect(payload(s)).toEqual(UNNAMED);
  });

  test.each(["noInviteOpen", "decidingToAsk", "waitingForAdminToAccept"] as const)(
    "a garbled link in %s stays put with an error",
    async (name) => {
      const s = setup();
      if (name !== "noInviteOpen") await s.send("openLink", { text: LINK });
      if (name === "waitingForAdminToAccept") await s.send("askToJoin");
      await s.send("openLink", { text: "justus://join/not-a-link" });
      expect(s.actor.state.name).toBe(name === "noInviteOpen" ? "showingLinkProblem" : name);
      expect(error(s)).toBe(GARBLED_LINK);
    },
  );

  test("a garbled link in declined stays declined", async () => {
    const s = setup();
    await s.send("reopenRequest", { ask: ask("declined") });
    await s.send("openLink", { text: "nope" });
    expect(s.actor.state.name).toBe("declinedByAdmin");
    expect(error(s)).toBe(GARBLED_LINK);
  });

  test.each([
    "noInviteOpen",
    "decidingToAsk",
    "waitingForAdminToAccept",
    "declinedByAdmin",
  ] as const)("an old link in %s stays put with its own message", async (name) => {
    const s = setup();
    if (name === "declinedByAdmin") await s.send("reopenRequest", { ask: ask("declined") });
    else if (name !== "noInviteOpen") await s.send("openLink", { text: LINK });
    if (name === "waitingForAdminToAccept") await s.send("askToJoin");
    await s.send("openLink", { text: `justus://join/${"a".repeat(64)}?n=Lisbon&a=Nils` });
    expect(s.actor.state.name).toBe(name === "noInviteOpen" ? "showingLinkProblem" : name);
    expect(error(s)).toBe(
      "This link no longer works. Ask the person who invited you for a new invite link.",
    );
  });

  test("an old link without a hint is told to ask the person who invited you", async () => {
    const s = setup();
    await s.send("openLink", { text: `justus://join/${"a".repeat(64)}` });
    expect(error(s)).toBe(
      "This link no longer works. Ask the person who invited you for a new invite link.",
    );
  });

  test.each([["own"], ["member"]] as const)(
    "a link to an album that is %s opens the album",
    async (kind) => {
      const s = setup({ known: { kind, folderId: "f1" } });
      await s.send("openLink", { text: LINK });
      expect(s.actor.state.name).toBe("alreadyInAlbum");
      expect(s.outputs).toEqual([{ type: "openAlbum", payload: { folderId: "f1" } }]);
    },
  );

  test("a link with a waiting ask shows waiting, without sending again", async () => {
    let calls = 0;
    const s = setup({
      known: { kind: "waiting" },
      port: { ask: async () => (calls++, [undefined, {}]) },
    });
    await s.send("openLink", { text: LINK });
    expect(s.actor.state.name).toBe("waitingForAdminToAccept");
    expect(calls).toBe(0);
  });

  test("a good link clears an earlier error", async () => {
    const s = setup();
    await s.send("openLink", { text: "nope" });
    await s.send("openLink", { text: LINK });
    expect(error(s)).toBe("");
  });

  test("a link opened while waiting switches to what it says", async () => {
    const s = await waitingSetup();
    const other = { ...INVITE, code: "c".repeat(64) };
    await s.send("openLink", { text: buildInviteLink(other) });
    expect(s.actor.state.name).toBe("decidingToAsk");
    expect(payload(s)).toEqual({ ...other, album: "", ownerName: "", linkAlbum: HINTS.album });
  });
});

function ask(status: AskSummary["status"]): AskSummary {
  return {
    code: INVITE.code,
    owner: INVITE.owner,
    albumName: "Spain 2026",
    ownerName: "Ada",
    askedAt: 1,
    status,
  };
}

/** A request made through a link that named the album: the row keeps the link's album name. */
function linked(status: AskSummary["status"]): AskSummary {
  return { ...ask(status), linkAlbum: HINTS.album };
}

describe("checkingLink", () => {
  const portWith = (checkLink: JoinPort["checkLink"]) => {
    const asks: JoinInvite[] = [];
    const port: JoinPort = {
      ask: async (invite) => {
        asks.push(invite);
        return [undefined, {}];
      },
      checkLink,
    };
    return { port, asks };
  };

  test("a link its owner turned off is refused at Continue, and nothing is sent", async () => {
    const { port, asks } = portWith(async () => [undefined, { turnedOff: true }]);
    const s = setup({ port });
    await s.send("openLink", { text: LINK });
    expect(stoppedWhy(s.actor)).toBe("turnedOff");
    expect(payload(s)).toEqual({ ...UNNAMED, why: "turnedOff" });
    expect(asks).toEqual([]);
    expect(s.outputs).toEqual([]);
  });

  test("a link that is not off asks the question", async () => {
    const s = setup({ port: portWith(async () => [undefined, { turnedOff: false }]).port });
    await s.send("openLink", { text: LINK });
    expect(s.actor.state.name).toBe("decidingToAsk");
  });

  test.each([
    ["rejects", async () => Promise.reject(new Error("down"))],
    ["returns an error", async () => [{ code: "X" }, null] as [unknown, unknown]],
    [
      "returns a garbled result",
      async () => [undefined, { turnedOff: "yes" }] as [unknown, unknown],
    ],
  ])("a check that %s asks the question", async (_name, checkLink) => {
    const s = setup({ port: portWith(checkLink).port });
    await s.send("openLink", { text: LINK });
    expect(s.actor.state.name).toBe("decidingToAsk");
  });

  test("a port with no check asks the question", async () => {
    const s = setup({ port: { ask: async () => [undefined, {}] } });
    await s.send("openLink", { text: LINK });
    expect(s.actor.state.name).toBe("decidingToAsk");
  });
});

describe("reopenRequest", () => {
  test.each([
    ["waiting", "waitingForAdminToAccept"],
    ["declined", "declinedByAdmin"],
  ] as const)("a %s row opens %s", async (status, expected) => {
    const s = setup();
    await s.send("reopenRequest", { ask: ask(status) });
    expect(s.actor.state.name).toBe(expected);
    expect(payload(s)).toEqual(ROW_NAMED);
  });
});

describe("decidingToAsk", () => {
  test("not now sends nothing", async () => {
    let calls = 0;
    const s = setup({ port: { ask: async () => (calls++, [undefined, {}]) } });
    await s.send("openLink", { text: LINK });
    await s.send("notNow");
    expect(s.actor.state.name).toBe("noInviteOpen");
    expect(calls).toBe(0);
  });

  test("ask sends the invite and waits", async () => {
    const seen: JoinInvite[] = [];
    const s = await waitingSetup({ port: { ask: async (i) => (seen.push(i), [undefined, {}]) } });
    expect(s.actor.state.name).toBe("waitingForAdminToAccept");
    expect(seen).toEqual([UNNAMED]);
    expect(payload(s)).toEqual(UNNAMED);
  });

  test("ask locks the screen while sending", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const s = setup({ port: { ask: async () => (await gate, [undefined, {}]) } });
    await s.send("openLink", { text: LINK });
    s.actor.send({ type: "askToJoin" } as never);
    await Promise.resolve();
    expect(s.actor.state.name).toBe("sendingRequest");
    s.actor.send({ type: "notNow" } as never);
    s.actor.send({ type: "askToJoin" } as never);
    release();
    await s.actor.settled();
    expect(s.actor.state.name).toBe("waitingForAdminToAccept");
  });

  test.each([
    ["rejects", { ask: async () => Promise.reject(new Error("x")) }],
    ["returns an error", { ask: async () => [new Error("x"), undefined] as [unknown, unknown] }],
  ])("a send that %s goes back to decidingToAsk with an error", async (_n, port) => {
    const s = await waitingSetup({ port });
    expect(s.actor.state.name).toBe("decidingToAsk");
    expect(s.actor.snapshot().context).toMatchObject({ error: SEND_FAILED, detail: "x" });
    expect(payload(s)).toEqual(UNNAMED);
  });

  test("a retry after a failed send works", async () => {
    let fail = true;
    const s = await waitingSetup({
      port: { ask: async () => (fail ? [new Error("x"), undefined] : [undefined, {}]) },
    });
    fail = false;
    await s.send("askToJoin");
    expect(s.actor.state.name).toBe("waitingForAdminToAccept");
    expect(error(s)).toBe("");
  });
});

describe("ask with the keep-everything choice", () => {
  test("keepAll reaches the port", async () => {
    const seen: (JoinInvite & { keepAll?: KeepAllChoice })[] = [];
    const s = setup({ port: { ask: async (i) => (seen.push(i), [undefined, {}]) } });
    await s.send("openLink", { text: LINK });
    await s.send("askToJoin", { keepAll: { mobileData: true } });
    expect(seen[0]?.keepAll).toEqual({ mobileData: true });
  });

  test("Ask again from declined sends no choice", async () => {
    const seen: (JoinInvite & { keepAll?: KeepAllChoice })[] = [];
    const s = setup({ port: { ask: async (i) => (seen.push(i), [undefined, {}]) } });
    await s.send("reopenRequest", { ask: ask("declined") });
    await s.send("askAgain");
    expect(seen).toHaveLength(1);
    expect(seen[0]).not.toHaveProperty("keepAll");
  });
});

describe("waitingForAdminToAccept", () => {
  test("closeWaiting goes to noInvite and sends nothing", async () => {
    const s = await waitingSetup();
    await s.send("closeWaiting");
    expect(s.actor.state.name).toBe("noInviteOpen");
    expect(s.outputs).toEqual([]);
  });

  test("accepted opens the album", async () => {
    const s = await waitingSetup();
    await s.send("requestAnswered", { code: INVITE.code, answer: "accepted", folderId: "f9" });
    expect(s.actor.state.name).toBe("joinedAlbum");
    expect(s.outputs).toEqual([{ type: "openAlbum", payload: { folderId: "f9" } }]);
  });

  test("declined shows declined", async () => {
    const s = await waitingSetup();
    await s.send("requestAnswered", { code: INVITE.code, answer: "declined" });
    expect(s.actor.state.name).toBe("declinedByAdmin");
    expect(payload(s)).toEqual(UNNAMED);
  });

  test.each(["accepted", "declined"] as const)(
    "an answer for another code (%s) changes nothing",
    async (answer) => {
      const s = await waitingSetup();
      await s.send("requestAnswered", { code: "c".repeat(64), answer, folderId: "f9" });
      expect(s.actor.state.name).toBe("waitingForAdminToAccept");
      expect(s.outputs).toEqual([]);
    },
  );

  test("an accepted answer with no folder keeps waiting", async () => {
    const s = await waitingSetup();
    await s.send("requestAnswered", { code: INVITE.code, answer: "accepted" });
    expect(s.actor.state.name).toBe("waitingForAdminToAccept");
  });

  test("an answer for another code is ignored while waiting", async () => {
    const s = await waitingSetup();
    await s.send("requestAnswered", { code: "c".repeat(64), answer: "accepted", folderId: "f9" });
    expect(s.actor.state.name).toBe("waitingForAdminToAccept");
    expect(s.outputs).toEqual([]);
  });
});

describe("cancelRequest", () => {
  test("Cancel request takes the request back", async () => {
    const s = await waitingSetup();
    await s.send("cancelRequest");
    expect(s.actor.state.name).toBe("noInviteOpen");
    expect(s.outputs.at(-1)).toEqual({ type: "cancelAsk", payload: { code: INVITE.code } });
  });

  test("after Cancel request, a decline for that code stays quiet", async () => {
    const s = await waitingSetup();
    await s.send("cancelRequest");
    await s.send("requestAnswered", { code: INVITE.code, answer: "declined" });
    expect(s.actor.state.name).toBe("noInviteOpen");
  });

  test("Cancel request does nothing outside the waiting screen", async () => {
    const deciding = setup();
    await deciding.send("openLink", { text: LINK });
    const declined = await waitingSetup();
    await declined.send("requestAnswered", { code: INVITE.code, answer: "declined" });
    const expired = setup();
    expired.clock.advance(600_000);
    await expired.send("openLink", {
      text: buildInviteLink({ ...INVITE, expiresAt: 600_000 }),
    });
    for (const [s, name] of [
      [deciding, "decidingToAsk"],
      [declined, "declinedByAdmin"],
      [expired, "linkStopped"],
    ] as const) {
      const before = s.outputs.length;
      await s.send("cancelRequest");
      expect(s.actor.state.name).toBe(name);
      expect(s.outputs.length).toBe(before);
    }
  });
});

describe("askToJoin at the end", () => {
  const END = 600_000;
  const timed = buildInviteLink({ ...INVITE, expiresAt: END });

  test("Ask at the end shows the expired screen and sends nothing", async () => {
    let asked = 0;
    const s = setup({ port: { ask: async () => (asked++, [undefined, {}]) } });
    await s.send("openLink", { text: timed });
    s.clock.advance(END);
    await s.send("askToJoin");
    expect(stoppedWhy(s.actor)).toBe("expired");
    expect(asked).toBe(0);
  });

  test("Ask before the end still sends", async () => {
    const s = setup();
    await s.send("openLink", { text: timed });
    s.clock.advance(END - 1);
    await s.send("askToJoin");
    expect(s.actor.state.name).toBe("waitingForAdminToAccept");
  });

  test("a failed send, retried after the end, shows expired and clears the error", async () => {
    const s = setup({ port: { ask: async () => [new Error("x"), undefined] } });
    await s.send("openLink", { text: timed });
    await s.send("askToJoin");
    expect(error(s)).toBe(SEND_FAILED);
    s.clock.advance(END);
    await s.send("askToJoin");
    expect(stoppedWhy(s.actor)).toBe("expired");
    expect(error(s)).toBe("");
  });
});

describe("a link past its end time", () => {
  const END = 600_000;
  const timed = buildInviteLink({ ...INVITE, expiresAt: END });

  test("an open before the end asks to join", async () => {
    const s = setup();
    s.clock.advance(END - 1);
    await s.send("openLink", { text: timed });
    expect(s.actor.state.name).toBe("decidingToAsk");
  });

  test("an open at the end shows the expired screen and sends nothing", async () => {
    let asked = 0;
    const s = setup({ port: { ask: async () => (asked++, [undefined, {}]) } });
    s.clock.advance(END);
    await s.send("openLink", { text: timed });
    expect(stoppedWhy(s.actor)).toBe("expired");
    expect(payload(s)).toEqual({ ...UNNAMED, expiresAt: END, why: "expired" });
    await s.send("askToJoin");
    expect(stoppedWhy(s.actor)).toBe("expired");
    expect(asked).toBe(0);
    expect(EXPIRED_LINK).toBe("This invite link has expired.");
  });

  test.each([
    [{ kind: "own", folderId: "f1" }, "alreadyInAlbum"],
    [{ kind: "member", folderId: "f1" }, "alreadyInAlbum"],
    [{ kind: "waiting" }, "waitingForAdminToAccept"],
  ] as const)("a late link for a known %j shows %s", async (known, name) => {
    const s = setup({ known });
    s.clock.advance(END + 1);
    await s.send("openLink", { text: timed });
    expect(s.actor.state.name).toBe(name);
  });

  test("a link without an end opens however late", async () => {
    const s = setup();
    s.clock.advance(10 ** 12);
    await s.send("openLink", { text: LINK });
    expect(s.actor.state.name).toBe("decidingToAsk");
  });

  test("asked in time, the end passing changes nothing, then accepted joins", async () => {
    const s = setup();
    await s.send("openLink", { text: timed });
    await s.send("askToJoin");
    s.clock.advance(END * 2);
    await s.send("requestAnswered", { code: INVITE.code, answer: "accepted", folderId: "f1" });
    expect(s.actor.state.name).toBe("joinedAlbum");
  });

  test("OK goes to noInvite; a garbled paste keeps the expired screen", async () => {
    const s = setup();
    s.clock.advance(END);
    await s.send("openLink", { text: timed });
    await s.send("openLink", { text: "nope" });
    expect(stoppedWhy(s.actor)).toBe("expired");
    await s.send("closeStoppedLink");
    expect(s.actor.state.name).toBe("noInviteOpen");
  });

  test("a request row opens from the expired screen", async () => {
    const s = setup();
    s.clock.advance(END);
    await s.send("openLink", { text: timed });
    await s.send("reopenRequest", { ask: ask("waiting") });
    expect(s.actor.state.name).toBe("waitingForAdminToAccept");
  });
});

describe("declined", () => {
  test("OK on a decline asks the app to take the request off this phone", async () => {
    const s = setup();
    await s.send("reopenRequest", { ask: ask("declined") });
    await s.send("dismissDecline");
    expect(s.actor.state.name).toBe("noInviteOpen");
    expect(s.outputs).toEqual([{ type: "dismissDeclinedAsk", payload: { code: INVITE.code } }]);
  });

  test("OK on a decline that just arrived does the same", async () => {
    const s = await waitingSetup();
    await s.send("requestAnswered", { code: INVITE.code, answer: "declined" });
    s.outputs.length = 0;
    await s.send("dismissDecline");
    expect(s.actor.state.name).toBe("noInviteOpen");
    expect(s.outputs).toEqual([{ type: "dismissDeclinedAsk", payload: { code: INVITE.code } }]);
  });

  test("the decline is final: a later answer does not change it", async () => {
    const s = setup();
    await s.send("reopenRequest", { ask: ask("declined") });
    await s.send("requestAnswered", { code: INVITE.code, answer: "accepted", folderId: "f9" });
    expect(s.actor.state.name).toBe("declinedByAdmin");
  });
});

describe("declined twice", () => {
  const declinedTwice = async (options: Parameters<typeof setup>[0] = {}) => {
    const s = await waitingSetup(options);
    await s.send("requestAnswered", { code: INVITE.code, answer: "declined" });
    await s.send("askAgain");
    await s.send("requestAnswered", { code: INVITE.code, answer: "declined" });
    return s;
  };

  test("a No after Ask again reads twice", async () => {
    const s = await declinedTwice();
    expect(s.actor.state.name).toBe("declinedTwiceByAdmin");
  });

  test("the first No still reads declined", async () => {
    const s = await waitingSetup();
    await s.send("requestAnswered", { code: INVITE.code, answer: "declined" });
    expect(s.actor.state.name).toBe("declinedByAdmin");
  });

  test("a stored ask marked declinedEarlier reads twice when its No arrives with no sheet open", async () => {
    const s = await waitingSetup({
      asked: () => ({ ...linked("waiting"), declinedEarlier: true }),
    });
    await s.send("closeWaiting");
    await s.send("requestAnswered", { code: INVITE.code, answer: "declined" });
    expect(s.actor.state.name).toBe("declinedTwiceByAdmin");
    expect(payload(s)).toEqual(NAMED);
  });

  test("a tapped Not accepted row marked declinedEarlier opens twice", async () => {
    const s = setup();
    await s.send("reopenRequest", { ask: { ...ask("declined"), declinedEarlier: true } });
    expect(s.actor.state.name).toBe("declinedTwiceByAdmin");
  });

  test("Close takes the request off this phone", async () => {
    const s = await declinedTwice();
    await s.send("dismissDecline");
    expect(s.actor.state.name).toBe("noInviteOpen");
    expect(s.outputs).toEqual([{ type: "dismissDeclinedAsk", payload: { code: INVITE.code } }]);
  });

  test("Ask again does nothing on the twice screen", async () => {
    const s = await declinedTwice();
    await s.send("askAgain");
    expect(s.actor.state.name).toBe("declinedTwiceByAdmin");
    expect(s.outputs).toEqual([]);
  });
});

describe("ask again", () => {
  const declined = async (options: Parameters<typeof setup>[0] = {}) => {
    const s = await waitingSetup(options);
    await s.send("requestAnswered", { code: INVITE.code, answer: "declined" });
    s.outputs.length = 0;
    return s;
  };

  test("sends the same request again and waits, without removing the ask", async () => {
    const sent: JoinInvite[] = [];
    const s = await declined({
      port: { ask: async (invite) => (sent.push(invite), [undefined, {}]) },
    });
    sent.length = 0;
    await s.send("askAgain");
    expect(sent).toEqual([UNNAMED]);
    expect(s.actor.state.name).toBe("waitingForAdminToAccept");
    expect(s.outputs).toEqual([]);
  });

  test("waits for an update when the phones differ", async () => {
    const s = await declined({
      asked: () => ({ ...ask("waiting"), whoMustUpdate: "you" }),
    });
    await s.send("askAgain");
    expect(s.actor.state.name).toBe("waitingForYouToUpdate");
  });

  test("a failed send returns to the declined screen with the error, and Ask again retries", async () => {
    let fail = false;
    const s = await declined({
      port: { ask: async () => (fail ? [new Error("down"), null] : [undefined, {}]) },
    });
    fail = true;
    await s.send("askAgain");
    expect(s.actor.state.name).toBe("declinedByAdmin");
    expect(error(s)).toBe(SEND_FAILED);
    fail = false;
    await s.send("askAgain");
    expect(s.actor.state.name).toBe("waitingForAdminToAccept");
    expect(error(s)).toBe("");
  });

  test("Not now after a failed send removes the ask and clears the error", async () => {
    let fail = false;
    const s = await declined({
      port: { ask: async () => (fail ? [new Error("down"), null] : [undefined, {}]) },
    });
    fail = true;
    await s.send("askAgain");
    await s.send("dismissDecline");
    expect(s.actor.state.name).toBe("noInviteOpen");
    expect(error(s)).toBe("");
    expect(s.outputs).toEqual([{ type: "dismissDeclinedAsk", payload: { code: INVITE.code } }]);
  });

  test("an accept while sending again opens the album", async () => {
    let hold: Promise<void> | undefined;
    const s = await declined({
      port: {
        ask: async () => {
          await hold;
          return [undefined, {}];
        },
      },
    });
    let release = () => {};
    hold = new Promise<void>((r) => (release = r));
    s.actor.send({ type: "askAgain" } as never);
    await s.send("requestAnswered", { code: INVITE.code, answer: "accepted", folderId: "f1" });
    release();
    expect(s.actor.state.name).toBe("joinedAlbum");
    expect(s.outputs).toEqual([{ type: "openAlbum", payload: { folderId: "f1" } }]);
  });
});

describe("an answer for another request changes nothing", () => {
  const OTHER = "c".repeat(64);

  test("a send that is running keeps running", async () => {
    let asks = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const s = setup({
      port: { ask: async () => (asks++, await gate, [undefined, {}]) },
    });
    await s.send("openLink", { text: LINK });
    s.actor.send({ type: "askToJoin" } as never);
    await new Promise((r) => setTimeout(r, 0));
    expect(s.actor.state.name).toBe("sendingRequest");
    s.actor.send({
      type: "requestAnswered",
      payload: { code: OTHER, answer: "declined" },
    } as never);
    await new Promise((r) => setTimeout(r, 0));
    expect(s.actor.state.name).toBe("sendingRequest");
    release();
    await s.actor.settled();
    expect(asks).toBe(1);
  });

  test("a link check that is running keeps running", async () => {
    let checks = 0;
    const s = setup({
      port: {
        checkLink: () => (checks++, new Promise(() => {})),
        ask: async () => [undefined, {}],
      },
    });
    s.actor.send({ type: "openLink", payload: { text: LINK } } as never);
    await new Promise((r) => setTimeout(r, 0));
    expect(s.actor.state.name).toBe("checkingLink");
    s.actor.send({
      type: "requestAnswered",
      payload: { code: OTHER, answer: "declined" },
    } as never);
    await new Promise((r) => setTimeout(r, 0));
    expect(s.actor.state.name).toBe("checkingLink");
    expect(checks).toBe(1);
  });
});

describe("link states", () => {
  test("a link after an unusable link opens its screen", async () => {
    const s = setup();
    await s.send("openLink", { text: "nope" });
    expect(s.actor.state.name).toBe("showingLinkProblem");
    await s.send("openLink", { text: LINK });
    expect(s.actor.state.name).toBe("decidingToAsk");
    expect(error(s)).toBe("");
  });

  test("a link to an own album after joined opens the album again", async () => {
    const s = setup({ known: { kind: "own", folderId: "f1" } });
    await s.send("openLink", { text: LINK });
    await s.send("openLink", { text: LINK });
    expect(s.actor.state.name).toBe("alreadyInAlbum");
    expect(s.outputs).toHaveLength(2);
  });

  test("a garbled link after joined is unusable", async () => {
    const s = setup({ known: { kind: "own", folderId: "f1" } });
    await s.send("openLink", { text: LINK });
    await s.send("openLink", { text: "nope" });
    expect(s.actor.state.name).toBe("showingLinkProblem");
  });

  test("a request row opens from joined and from unusableLink", async () => {
    const s = setup({ known: { kind: "own", folderId: "f1" } });
    await s.send("openLink", { text: LINK });
    await s.send("reopenRequest", { ask: ask("waiting") });
    expect(s.actor.state.name).toBe("waitingForAdminToAccept");
    const t = setup();
    await t.send("openLink", { text: "nope" });
    await t.send("reopenRequest", { ask: ask("declined") });
    expect(t.actor.state.name).toBe("declinedByAdmin");
  });
});

describe("answers with no sheet open", () => {
  const found = (code: string) => (code === INVITE.code ? linked("waiting") : undefined);
  const accepted = { code: INVITE.code, answer: "accepted", folderId: "f9" };
  const declinedAnswer = { code: INVITE.code, answer: "declined" };

  async function closed(options: Parameters<typeof setup>[0] = {}) {
    const s = await waitingSetup(options);
    await s.send("closeWaiting");
    return s;
  }

  test("accepted after closeWaiting opens the album", async () => {
    const s = await closed();
    await s.send("requestAnswered", accepted);
    expect(s.actor.state.name).toBe("joinedAlbum");
    expect(s.outputs).toEqual([{ type: "openAlbum", payload: { folderId: "f9" } }]);
  });

  test("declined after closeWaiting shows the decline with the stored ask", async () => {
    const s = await closed({ asked: found });
    await s.send("requestAnswered", declinedAnswer);
    expect(s.actor.state.name).toBe("declinedByAdmin");
    expect(payload(s)).toEqual(NAMED);
  });

  test("Ask again after a decline with no sheet open names the link it was asked with", async () => {
    const sent: JoinInvite[] = [];
    const s = await closed({
      asked: () => ({ ...ask("waiting"), linkEnd: 5000 }),
      port: { ask: async (invite) => (sent.push(invite), [undefined, {}]) },
    });
    await s.send("requestAnswered", declinedAnswer);
    sent.length = 0;
    await s.send("askAgain");
    expect(sent.map((invite) => invite.expiresAt)).toEqual([5000]);
  });

  test("declined with no stored ask stays quiet", async () => {
    const s = await closed({ asked: () => undefined });
    await s.send("requestAnswered", declinedAnswer);
    expect(s.actor.state.name).toBe("noInviteOpen");
    expect(s.outputs).toEqual([]);
  });

  test("accepted with no folderId stays", async () => {
    const s = await closed();
    await s.send("requestAnswered", { code: INVITE.code, answer: "accepted" });
    expect(s.actor.state.name).toBe("noInviteOpen");
    expect(s.outputs).toEqual([]);
  });

  test("accepted from showingLinkProblem opens the album and keeps the error until the next link", async () => {
    const s = setup();
    await s.send("openLink", { text: "justus://join/not-a-link" });
    await s.send("requestAnswered", accepted);
    expect(s.actor.state.name).toBe("joinedAlbum");
    expect(error(s)).toBe(GARBLED_LINK);
    await s.send("openLink", { text: LINK });
    expect(error(s)).toBe("");
  });

  test("accepted while the copy steps show opens the album", async () => {
    const machine = setup();
    await machine.send("pasteFoundNothing");
    await machine.send("requestAnswered", accepted);
    expect({ state: machine.actor.state.name, outputs: machine.outputs }).toEqual({
      state: "joinedAlbum",
      outputs: [{ type: "openAlbum", payload: { folderId: "f9" } }],
    });
  });

  test("an accept names the album it opened", async () => {
    const s = setup();
    await s.send("openLink", { text: LINK });
    await s.send("askToJoin");
    await s.send("requestAnswered", { code: INVITE.code, answer: "accepted", folderId: "f9" });
    expect(s.actor.state.name).toBe("joinedAlbum");
    expect(s.actor.snapshot().payload).toEqual({ folderId: "f9" });
  });

  test("moving on after an accept clears the line; in any other state it changes nothing", async () => {
    const s = setup();
    await s.send("openLink", { text: LINK });
    await s.send("joinerMovedOn");
    expect(s.actor.state.name).toBe("decidingToAsk");
    await s.send("askToJoin");
    await s.send("requestAnswered", { code: INVITE.code, answer: "accepted", folderId: "f9" });
    await s.send("joinerMovedOn");
    expect(s.actor.state.name).toBe("noInviteOpen");
  });

  test("the line goes by itself 10 seconds after the accept", async () => {
    const joiner = setup();
    await joiner.send("openLink", { text: LINK });
    await joiner.send("askToJoin");
    await joiner.send("requestAnswered", accepted);
    joiner.clock.advance(9_999);
    await joiner.actor.settled();
    const beforeTimer = joiner.actor.state.name;
    joiner.clock.advance(1);
    await joiner.actor.settled();
    expect({ beforeTimer, afterTimer: joiner.actor.state.name }).toEqual({
      beforeTimer: "joinedAlbum",
      afterTimer: "noInviteOpen",
    });
  });

  test("moving on ends the line, and its timer never fires later", async () => {
    const joiner = setup();
    await joiner.send("openLink", { text: LINK });
    await joiner.send("askToJoin");
    await joiner.send("requestAnswered", accepted);
    await joiner.send("joinerMovedOn");
    joiner.clock.advance(10_000);
    await joiner.actor.settled();
    expect({ state: joiner.actor.state.name, outputs: joiner.outputs.map((o) => o.type) }).toEqual({
      state: "noInviteOpen",
      outputs: ["openAlbum"],
    });
  });

  test("an answer with no row while the line shows keeps the line's album", async () => {
    const s = await closed({ asked: () => undefined });
    await s.send("requestAnswered", accepted);
    await s.send("requestAnswered", { code: "other", answer: "declined" });
    await s.send("requestAnswered", { code: "other", answer: "linkOff" });
    await s.send("requestAnswered", { code: "other", answer: "accepted" });
    expect(s.actor.state.name).toBe("joinedAlbum");
    expect(s.actor.snapshot().payload).toEqual({ folderId: "f9" });
  });

  test("an accept over another open sheet names the album it opened", async () => {
    const s = setup();
    await s.send("openLink", { text: LINK });
    expect(s.actor.state.name).toBe("decidingToAsk");
    await s.send("requestAnswered", accepted);
    expect(s.actor.state.name).toBe("joinedAlbum");
    expect(s.actor.snapshot().payload).toEqual({ folderId: "f9" });
  });

  test("a second accept from joinedAlbum opens a second album", async () => {
    const s = await closed();
    await s.send("requestAnswered", accepted);
    await s.send("requestAnswered", { ...accepted, folderId: "f10" });
    expect(s.actor.state.name).toBe("joinedAlbum");
    expect(s.outputs.map((o) => o.payload)).toEqual([{ folderId: "f9" }, { folderId: "f10" }]);
  });

  test("a decline in decidingToAsk leaves the sheet alone", async () => {
    const s = setup({ asked: found });
    await s.send("openLink", { text: LINK });
    await s.send("requestAnswered", declinedAnswer);
    expect(s.actor.state.name).toBe("decidingToAsk");
    expect(payload(s)).toEqual(NAMED);
    expect(s.outputs).toEqual([]);
  });

  test("an accept in decidingToAsk opens the album", async () => {
    const s = setup();
    await s.send("openLink", { text: LINK });
    await s.send("requestAnswered", accepted);
    expect(s.actor.state.name).toBe("joinedAlbum");
    expect(s.outputs).toEqual([{ type: "openAlbum", payload: { folderId: "f9" } }]);
  });

  test("an accept over an expired link opens the album", async () => {
    const s = setup();
    s.clock.advance(600_000);
    await s.send("openLink", { text: buildInviteLink({ ...INVITE, expiresAt: 600_000 }) });
    expect(stoppedWhy(s.actor)).toBe("expired");
    await s.send("requestAnswered", accepted);
    expect(s.actor.state.name).toBe("joinedAlbum");
    expect(s.outputs).toEqual([{ type: "openAlbum", payload: { folderId: "f9" } }]);
  });
});

describe("the welcome", () => {
  const CUT_OFF = "justus://join?i=abc123";
  const known = (kind: Known["kind"]): Known =>
    kind === "member" ? { kind, folderId: "f1" } : ({ kind } as Known);

  test("a link opened during the welcome asks once the name is saved", async () => {
    const s = setup();
    await s.send("welcomeStarted");
    expect(s.actor.state.name).toBe("showingWelcome");
    await s.send("openLink", { text: LINK });
    expect(s.actor.state.name).toBe("holdingInviteUntilWelcomeEnds");
    expect(payload(s)).toEqual(LINKED);
    await s.send("welcomeEnded");
    expect(s.actor.state.name).toBe("decidingToAsk");
    expect(payload(s)).toEqual(UNNAMED);
  });

  test("a second link replaces the held one", async () => {
    const s = setup();
    const other = { ...INVITE, code: "c".repeat(64) };
    await s.send("welcomeStarted");
    await s.send("openLink", { text: LINK });
    await s.send("openLink", { text: buildInviteLink(other) });
    expect(payload(s)).toEqual({ ...other, linkAlbum: HINTS.album });
  });

  test("a garbled link keeps the held one and shows no error", async () => {
    const s = setup();
    await s.send("welcomeStarted");
    await s.send("openLink", { text: LINK });
    await s.send("openLink", { text: "hello" });
    expect(s.actor.state.name).toBe("holdingInviteUntilWelcomeEnds");
    expect(payload(s)).toEqual(LINKED);
    expect(error(s)).toBe("");
  });

  test("a cut-off link during the welcome is told of after it", async () => {
    const plain = setup();
    await plain.send("openLink", { text: CUT_OFF });
    const s = setup();
    await s.send("welcomeStarted");
    await s.send("openLink", { text: CUT_OFF });
    expect(error(s)).toBe("");
    await s.send("welcomeEnded");
    expect(s.actor.state.name).toBe("showingLinkProblem");
    expect(error(s)).toBe(error(plain));
    expect(error(s)).not.toBe("");
  });

  test("a usable link after a cut-off one during the welcome opens with no error", async () => {
    const s = setup();
    await s.send("welcomeStarted");
    await s.send("openLink", { text: CUT_OFF });
    await s.send("openLink", { text: LINK });
    expect(error(s)).toBe("");
    await s.send("welcomeEnded");
    expect(s.actor.state.name).toBe("decidingToAsk");
  });

  test("the welcome ends with nothing open when no link came", async () => {
    const s = setup();
    await s.send("welcomeStarted");
    await s.send("welcomeEnded");
    expect(s.actor.state.name).toBe("noInviteOpen");
    expect(error(s)).toBe("");
  });

  test("a link that ended during the welcome shows as ended", async () => {
    const s = setup();
    await s.send("welcomeStarted");
    await s.send("openLink", { text: buildInviteLink({ ...INVITE, expiresAt: 600_000 }) });
    s.clock.advance(600_000);
    await s.send("welcomeEnded");
    expect(stoppedWhy(s.actor)).toBe("expired");
    expect(s.outputs).toEqual([]);
  });

  test("a link to an album already joined opens the album", async () => {
    const s = setup({ known: known("member") });
    await s.send("welcomeStarted");
    await s.send("openLink", { text: LINK });
    await s.send("welcomeEnded");
    expect(s.actor.state.name).toBe("alreadyInAlbum");
    expect(s.outputs).toEqual([{ type: "openAlbum", payload: { folderId: "f1" } }]);
  });

  test("a link already asked through shows the waiting screen", async () => {
    const s = setup({ known: known("waiting") });
    await s.send("welcomeStarted");
    await s.send("openLink", { text: LINK });
    await s.send("welcomeEnded");
    expect(s.actor.state.name).toBe("waitingForAdminToAccept");
  });

  test("answers while holding change nothing", async () => {
    const s = setup();
    await s.send("welcomeStarted");
    await s.send("openLink", { text: LINK });
    await s.send("requestAnswered", { code: INVITE.code, answer: "accepted", folderId: "f1" });
    await s.send("reopenRequest", { ask: ask("waiting") });
    expect(s.actor.state.name).toBe("holdingInviteUntilWelcomeEnds");
    expect(payload(s)).toEqual(LINKED);
  });

  test("welcomeStarted and welcomeEnded outside the welcome are dropped", async () => {
    const s = setup();
    await s.send("welcomeEnded");
    expect(s.actor.state.name).toBe("noInviteOpen");
    await s.send("openLink", { text: LINK });
    await s.send("welcomeStarted");
    await s.send("welcomeEnded");
    expect(s.actor.state.name).toBe("decidingToAsk");
  });
});

describe("pasteFoundNothing", () => {
  test("shows how to copy the link, with no error", async () => {
    const s = setup();
    await s.send("pasteFoundNothing");
    expect(s.actor.state.name).toBe("showingHowToCopy");
    expect(error(s)).toBe("");
  });

  test("from a problem line it replaces the problem with the steps", async () => {
    const sheet = setup();
    await sheet.send("askWithPastedLink", { text: "hello" });
    await sheet.send("pasteFoundNothing");
    expect(sheet.actor.state.name).toBe("showingHowToCopy");
    expect(error(sheet)).toBe("");
  });

  test("from the steps it stays on the steps", async () => {
    const sheet = setup();
    await sheet.send("pasteFoundNothing");
    await sheet.send("pasteFoundNothing");
    expect(sheet.actor.state.name).toBe("showingHowToCopy");
  });

  test("is dropped while a question is open", async () => {
    const s = setup();
    await s.send("openLink", { text: LINK });
    await s.send("pasteFoundNothing");
    expect(s.actor.state.name).toBe("decidingToAsk");
  });
});

describe("askWithPastedLink", () => {
  const OFF =
    "The person who invited you turned off this link. Ask the person who invited you for a new link if you still want to join.";
  const EXPIRED = "This invite link has expired. Ask the person who invited you for a new one.";
  const tick = () => new Promise((r) => setTimeout(r, 0));

  /** A port whose check and send wait until the test lets them go. */
  function heldPort(turnedOff = false) {
    const asks: JoinInvite[] = [];
    const release: { check: () => void; send: (result?: [unknown, unknown]) => void } = {
      check: () => {},
      send: () => {},
    };
    const port: JoinPort = {
      checkLink: () =>
        new Promise((resolve) => {
          release.check = () => resolve([undefined, { turnedOff }]);
        }),
      ask: (invite) =>
        new Promise((resolve) => {
          asks.push(invite);
          release.send = (result = [undefined, {}]) => resolve(result);
        }),
    };
    return { port, asks, release };
  }
  const paste = (s: Setup, text = LINK) =>
    s.actor.send({ type: "askWithPastedLink", payload: { text } } as never);
  /** Taps "Ask to join" in the question without waiting for the send, which a held port keeps open. */
  function tapAsk(sheet: Setup) {
    sheet.actor.send({ type: "askToJoin", payload: { keepAll: false } } as never);
  }

  test("a new link is checked, asked about, then sent once the person chooses", async () => {
    const { port, asks, release } = heldPort();
    const s = setup({ port });
    paste(s);
    await tick();
    expect(s.actor.state.name).toBe("checkingPastedLink");
    release.check();
    await tick();
    expect(s.actor.state.name).toBe("decidingToAsk");
    expect(asks).toEqual([]);
    tapAsk(s);
    await tick();
    release.send();
    await tick();
    expect(s.actor.state.name).toBe("waitingForAdminToAccept");
    expect(asks).toEqual([{ ...UNNAMED, keepAll: false }]);
    expect(error(s)).toBe("");
  });

  test.each(["checkingPastedLink", "sendingRequest"])(
    "a second tap during %s sends nothing more",
    async (during) => {
      const { port, asks, release } = heldPort();
      const s = setup({ port });
      paste(s);
      await tick();
      if (during === "sendingRequest") {
        release.check();
        await tick();
        tapAsk(s);
        await tick();
      }
      expect(s.actor.state.name).toBe(during);
      paste(s);
      await tick();
      expect(s.actor.state.name).toBe(during);
      if (during === "checkingPastedLink") {
        release.check();
        await tick();
        tapAsk(s);
        await tick();
      }
      release.send();
      await tick();
      expect(asks).toHaveLength(1);
      expect(s.actor.state.name).toBe("waitingForAdminToAccept");
    },
  );

  test("blank text shows how to copy the link, with no error", async () => {
    const s = setup();
    await s.send("askWithPastedLink", { text: "  " });
    expect(s.actor.state.name).toBe("showingHowToCopy");
    expect(error(s)).toBe("");
  });

  test("a good link after the steps opens the question", async () => {
    const sheet = setup();
    await sheet.send("pasteFoundNothing");
    await sheet.send("openLink", { text: LINK });
    expect(sheet.actor.state.name).toBe("decidingToAsk");
  });

  test("a good pasted link after the steps is checked and sent", async () => {
    const { port, asks, release } = heldPort();
    const sheet = setup({ port });
    await sheet.send("pasteFoundNothing");
    paste(sheet);
    await tick();
    expect(sheet.actor.state.name).toBe("checkingPastedLink");
    release.check();
    await tick();
    tapAsk(sheet);
    await tick();
    release.send();
    await tick();
    expect({ state: sheet.actor.state.name, asks }).toEqual({
      state: "waitingForAdminToAccept",
      asks: [{ ...UNNAMED, keepAll: false }],
    });
  });

  test("typing after the steps clears them", async () => {
    const sheet = setup();
    await sheet.send("pasteFoundNothing");
    await sheet.send("linkEdited");
    expect(sheet.actor.state.name).toBe("noInviteOpen");
  });

  test("text that is not a link says so", async () => {
    const s = setup();
    await s.send("askWithPastedLink", { text: "hello" });
    expect(s.actor.state.name).toBe("showingLinkProblem");
    expect(error(s)).toBe(GARBLED_LINK);
  });

  test("an old link names its owner", async () => {
    const s = setup();
    await s.send("askWithPastedLink", { text: `justus://join/${INVITE.code}?n=Lisbon&a=Nils` });
    expect(s.actor.state.name).toBe("showingLinkProblem");
    expect(error(s)).toBe(oldLinkMessage(""));
  });

  test("a link that has ended says so and sends nothing", async () => {
    const asks: JoinInvite[] = [];
    let checks = 0;
    const s = setup({
      port: {
        ask: async (i) => (asks.push(i), [undefined, {}]),
        checkLink: async () => (checks++, [undefined, { turnedOff: false }]),
      },
    });
    s.clock.advance(600_000);
    await s.send("askWithPastedLink", { text: buildInviteLink({ ...INVITE, expiresAt: 600_000 }) });
    expect(checks).toBe(0);
    expect(s.actor.state.name).toBe("showingLinkProblem");
    expect(error(s)).toBe(EXPIRED);
    expect(asks).toEqual([]);
  });

  test("a link that ends during the check says so and sends nothing", async () => {
    const { port, asks, release } = heldPort();
    const s = setup({ port });
    paste(s, buildInviteLink({ ...INVITE, expiresAt: 600_000 }));
    await tick();
    expect(s.actor.state.name).toBe("checkingPastedLink");
    s.clock.advance(600_000);
    release.check();
    await tick();
    expect(s.actor.state.name).toBe("showingLinkProblem");
    expect(error(s)).toBe(EXPIRED);
    expect(asks).toEqual([]);
  });

  test("a link its owner turned off is refused under the box and sends nothing", async () => {
    const { port, asks, release } = heldPort(true);
    const s = setup({ port });
    paste(s);
    await tick();
    release.check();
    await tick();
    expect(s.actor.state.name).toBe("showingLinkProblem");
    expect(error(s)).toBe(OFF);
    expect(asks).toEqual([]);
  });

  test.each([
    [
      "turnedOff",
      "The person who invited you turned off this link. Ask the person who invited you for a new link if you still want to join.",
    ],
    [
      "ended",
      "The person who invited you turned off this link. Ask the person who invited you for a new link if you still want to join.",
    ],
    [
      "replaced",
      "The person who invited you turned off this link. Ask the person who invited you for the new link.",
    ],
    [
      "albumDeleted",
      "The person who invited you deleted this album. There is nothing to join any more.",
    ],
    ["expired", "This invite link has expired. Ask the person who invited you for a new one."],
    [undefined, "This invite link no longer works. Ask the person who invited you for a new one."],
  ] as const)("a link this phone knows stopped (%s) says so under the box", async (why, line) => {
    const asks: JoinInvite[] = [];
    const s = setup({
      known: { kind: "stopped", why },
      port: { ask: async (i) => (asks.push(i), [undefined, {}]) },
    });
    await s.send("askWithPastedLink", { text: LINK });
    expect(s.actor.state.name).toBe("showingLinkProblem");
    expect(error(s)).toBe(line);
    expect(asks).toEqual([]);
    expect(s.outputs).toEqual([]);
  });

  test("a failed send says so on the question, and the next tap sends again", async () => {
    let calls = 0;
    const s = setup({
      port: { ask: async () => (++calls === 1 ? [{ code: "X" }, null] : [undefined, {}]) },
    });
    await s.send("askWithPastedLink", { text: LINK });
    await s.send("askToJoin", { keepAll: false });
    expect({ state: s.actor.state.name, error: error(s) }).toEqual({
      state: "decidingToAsk",
      error: SEND_FAILED,
    });
    await s.send("askToJoin", { keepAll: false });
    expect({ state: s.actor.state.name, calls, error: error(s) }).toEqual({
      state: "waitingForAdminToAccept",
      calls: 2,
      error: "",
    });
  });

  test.each(["own", "member"] as const)("a link to an album already %s opens it", async (kind) => {
    const s = setup({ known: { kind, folderId: "f1" } });
    await s.send("askWithPastedLink", { text: LINK });
    expect(s.actor.state.name).toBe("alreadyInAlbum");
    expect(s.outputs).toEqual([{ type: "openAlbum", payload: { folderId: "f1" } }]);
  });

  test("a link already asked through opens the waiting screen", async () => {
    const s = setup({ known: { kind: "waiting" } });
    await s.send("askWithPastedLink", { text: LINK });
    expect(s.actor.state.name).toBe("waitingForAdminToAccept");
  });

  test("a link tapped during the check wins", async () => {
    const { port, release } = heldPort();
    const s = setup({
      port,
      known: (i) => (i.code === "c".repeat(64) ? { kind: "waiting" } : { kind: "new" }),
    });
    paste(s);
    await tick();
    expect(s.actor.state.name).toBe("checkingPastedLink");
    await s.send("openLink", { text: buildInviteLink({ ...INVITE, code: "c".repeat(64) }) });
    expect(s.actor.state.name).toBe("waitingForAdminToAccept");
    release.check();
    await tick();
    expect(s.actor.state.name).toBe("waitingForAdminToAccept");
  });

  test.each(["checkingPastedLink", "sendingRequest"])(
    "an accept for another request during %s opens that album",
    async (during) => {
      const { port, release } = heldPort();
      const s = setup({ port });
      paste(s);
      await tick();
      if (during === "sendingRequest") {
        release.check();
        await tick();
        tapAsk(s);
        await tick();
      }
      expect(s.actor.state.name).toBe(during);
      await s.send("requestAnswered", { code: "d".repeat(64), answer: "accepted", folderId: "f9" });
      expect(s.actor.state.name).toBe("joinedAlbum");
      expect(s.outputs).toEqual([{ type: "openAlbum", payload: { folderId: "f9" } }]);
    },
  );

  test("typing after a problem clears it; elsewhere the edit is dropped", async () => {
    const s = setup();
    await s.send("askWithPastedLink", { text: "hello" });
    await s.send("linkEdited");
    expect(s.actor.state.name).toBe("noInviteOpen");
    expect(error(s)).toBe("");
    await s.send("linkEdited");
    expect(s.actor.state.name).toBe("noInviteOpen");
    await s.send("openLink", { text: LINK });
    await s.send("linkEdited");
    expect(s.actor.state.name).toBe("decidingToAsk");
  });
});

const make = recordRuns(joinRequestMachine);
const ROW = (status: AskSummary["status"]) => ask(status);

async function drive(
  steps: (send: Setup["send"], stateName: () => string) => Promise<void>,
  options: Parameters<typeof setup>[0] = {},
) {
  const actor = make.create({ clock: VirtualClock(), ...options });
  const send = async (type: string, payload?: unknown) => {
    actor.send({ type, payload } as never);
    await actor.settled();
  };
  await steps(send, () => actor.state.name);
  return actor;
}

test("Maya asks to join, and Nils accepts her as a Collaborator", async () => {
  const actor = await drive(async (send) => {
    await send("askWithPastedLink", { text: LINK });
    await send("requestAnswered", { code: INVITE.code, answer: "accepted", folderId: "f1" });
  });
  expect(actor.state.name).toBe("joinedAlbum");
});

test("Joe opens Tom's link during the welcome and asks once his name is saved", async () => {
  const actor = await drive(async (send) => {
    await send("welcomeStarted");
    await send("openLink", { text: LINK });
    await send("welcomeEnded");
    await send("askToJoin");
    await send("requestAnswered", { code: INVITE.code, answer: "accepted", folderId: "f1" });
  });
  expect(actor.state.name).toBe("joinedAlbum");
});

test("Joe taps Paste with nothing copied", async () => {
  const actor = await drive(async (send) => {
    await send("pasteFoundNothing");
  });
  expect(actor.state.name).toBe("showingHowToCopy");
});

test("Maya: asks and is declined", async () => {
  const actor = await drive(async (send) => {
    await send("openLink", { text: LINK });
    await send("askToJoin");
    await send("requestAnswered", { code: INVITE.code, answer: "declined" });
  });
  expect(actor.state.name).toBe("declinedByAdmin");
});

test("Ana is declined and asks again in one tap", async () => {
  const actor = await drive(async (send) => {
    await send("openLink", { text: LINK });
    await send("askToJoin");
    await send("requestAnswered", { code: INVITE.code, answer: "declined" });
    await send("askAgain");
    await send("requestAnswered", { code: INVITE.code, answer: "accepted", folderId: "f1" });
  });
  expect(actor.state.name).toBe("joinedAlbum");
});

test("Ben is declined twice and can only close", async () => {
  const actor = await drive(async (send, stateName) => {
    await send("openLink", { text: LINK });
    await send("askToJoin");
    await send("requestAnswered", { code: INVITE.code, answer: "declined" });
    await send("askAgain");
    await send("requestAnswered", { code: INVITE.code, answer: "declined" });
    expect(stateName()).toBe("declinedTwiceByAdmin");
    await send("dismissDecline");
  });
  expect(actor.state.name).toBe("noInviteOpen");
});

test("Maya: reopens her ask while waiting", async () => {
  const actor = await drive(async (send) => {
    await send("openLink", { text: LINK });
    await send("askToJoin");
    await send("closeWaiting");
    await send("reopenRequest", { ask: ROW("waiting") });
  });
  expect(actor.state.name).toBe("waitingForAdminToAccept");
});

test("Maya: reopens her ask after a decline", async () => {
  const actor = await drive(async (send) => {
    await send("openLink", { text: LINK });
    await send("askToJoin");
    await send("requestAnswered", { code: INVITE.code, answer: "declined" });
    await send("dismissDecline");
    await send("reopenRequest", { ask: ROW("declined") });
  });
  expect(actor.state.name).toBe("declinedByAdmin");
});

test("Maya: opens a link from before the new key", async () => {
  const actor = await drive(async (send) => {
    await send("openLink", { text: `justus://join/${INVITE.code}?n=Spain 2026&a=Nils` });
  });
  expect(actor.state.name).toBe("showingLinkProblem");
});

test("Maya opens Nils's link after it ended", async () => {
  const clock = VirtualClock();
  const actor = make.create({ clock });
  const send = async (type: string, payload?: unknown) => {
    actor.send({ type, payload } as never);
    await actor.settled();
  };
  clock.advance(600_000);
  await send("openLink", { text: buildInviteLink({ ...INVITE, expiresAt: 600_000 }) });
  expect(stoppedWhy(actor)).toBe("expired");
});

test("Maya reopens the ended link she already asked through", async () => {
  let asked = false;
  const s = setup({
    port: { ask: async () => ((asked = true), [undefined, {}]) },
    known: () => (asked ? { kind: "waiting" } : { kind: "new" }),
  });
  const timed = buildInviteLink({ ...INVITE, expiresAt: 600_000 });
  await s.send("openLink", { text: timed });
  await s.send("askToJoin");
  await s.send("closeWaiting");
  s.clock.advance(600_000);
  await s.send("openLink", { text: timed });
  expect(s.actor.state.name).toBe("waitingForAdminToAccept");
});

test("Maya cancels her request", async () => {
  const actor = await drive(async (send) => {
    await send("openLink", { text: LINK });
    await send("askToJoin");
    await send("cancelRequest");
  });
  expect(actor.state.name).toBe("noInviteOpen");
});

test("Maya cancels, then asks again with the same link", async () => {
  const actor = await drive(async (send) => {
    await send("openLink", { text: LINK });
    await send("askToJoin");
    await send("cancelRequest");
    await send("openLink", { text: LINK });
  });
  expect(actor.state.name).toBe("decidingToAsk");
});

test("Maya leaves the question open past the end, then taps Ask", async () => {
  const clock = VirtualClock();
  const actor = make.create({ clock });
  const send = async (type: string, payload?: unknown) => {
    actor.send({ type, payload } as never);
    await actor.settled();
  };
  await send("openLink", { text: buildInviteLink({ ...INVITE, expiresAt: 600_000 }) });
  clock.advance(600_000);
  await send("askToJoin");
  expect(stoppedWhy(actor)).toBe("expired");
});

test("Maya: asks in time, the link ends, Nils accepts", async () => {
  const clock = VirtualClock();
  const actor = make.create({ clock });
  const send = async (type: string, payload?: unknown) => {
    actor.send({ type, payload } as never);
    await actor.settled();
  };
  await send("openLink", { text: buildInviteLink({ ...INVITE, expiresAt: 600_000 }) });
  await send("askToJoin");
  clock.advance(700_000);
  await send("requestAnswered", { code: INVITE.code, answer: "accepted", folderId: "f1" });
  expect(actor.state.name).toBe("joinedAlbum");
});

describe("stopped links", () => {
  const linkOff = { code: INVITE.code, answer: "linkOff" };
  const found = (code: string) => (code === INVITE.code ? linked("waiting") : undefined);
  const REASONS = ["expired", "turnedOff", "ended", "replaced", "albumDeleted", undefined] as const;

  test("another stopped row over an open one redraws with its own reason", async () => {
    const s = await screen("turnedOff");
    let redraws = 0;
    s.actor.on("change", { fn: () => void (redraws += 1) });
    await s.send("reopenRequest", { ask: { ...ask("linkOff"), why: "albumDeleted" } });
    expect(redraws).toBeGreaterThan(0);
    expect(stoppedWhy(s.actor)).toBe("albumDeleted");
  });

  async function screen(why?: string) {
    const s = await waitingSetup();
    await s.send("requestAnswered", { ...linkOff, why });
    return s;
  }

  test.each(REASONS)("a linkOff answer with why %s while waiting says so", async (why) => {
    const s = await screen(why);
    expect(stoppedWhy(s.actor)).toBe(why ?? "noReason");
    expect(payload(s)).toEqual({ ...UNNAMED, why });
  });

  test.each(REASONS)("a linkOff answer with why %s and the sheet closed says so", async (why) => {
    const s = await waitingSetup({ asked: found });
    await s.send("closeWaiting");
    await s.send("requestAnswered", { ...linkOff, why });
    expect(stoppedWhy(s.actor)).toBe(why ?? "noReason");
    expect(payload(s)).toEqual({ ...NAMED, why });
  });

  test.each(REASONS)("a row with why %s reopens into the reason", async (why) => {
    const s = setup();
    await s.send("reopenRequest", { ask: { ...ask("linkOff"), why } });
    expect(stoppedWhy(s.actor)).toBe(why ?? "noReason");
    expect(payload(s)).toEqual({ ...ROW_NAMED, why });
  });

  test.each(REASONS)(
    "a link known to be stopped with why %s says so and sends nothing",
    async (why) => {
      const s = setup({ known: { kind: "stopped", why } });
      await s.send("openLink", { text: LINK });
      expect(stoppedWhy(s.actor)).toBe(why ?? "noReason");
      expect(payload(s)).toEqual({ ...UNNAMED, why });
      expect(s.outputs).toEqual([]);
    },
  );

  test("a link both stopped and past its end time shows the stopped reason, not ended", async () => {
    const s = setup({ known: { kind: "stopped", why: "replaced" } });
    s.clock.advance(600_000);
    await s.send("openLink", { text: buildInviteLink({ ...INVITE, expiresAt: 600_000 }) });
    expect(stoppedWhy(s.actor)).toBe("replaced");
  });

  test("a linkOff for another code is ignored while waiting", async () => {
    const s = await waitingSetup();
    await s.send("requestAnswered", { code: "c".repeat(64), answer: "linkOff" });
    expect(s.actor.state.name).toBe("waitingForAdminToAccept");
  });

  test("linkOff with no stored ask stays quiet", async () => {
    const s = await waitingSetup({ asked: () => undefined });
    await s.send("closeWaiting");
    await s.send("requestAnswered", linkOff);
    expect(s.actor.state.name).toBe("noInviteOpen");
    expect(s.outputs).toEqual([]);
  });

  test("linkOff over Ask to join leaves the sheet alone", async () => {
    const s = setup({ asked: found });
    await s.send("openLink", { text: LINK });
    await s.send("requestAnswered", linkOff);
    expect(s.actor.state.name).toBe("decidingToAsk");
    expect(payload(s)).toEqual(NAMED);
  });

  test.each(REASONS)("Close with why %s takes the dead request off", async (why) => {
    const s = await screen(why);
    await s.send("closeStoppedLink");
    expect(s.actor.state.name).toBe("noInviteOpen");
    expect(s.outputs.at(-1)).toEqual({ type: "cancelAsk", payload: { code: INVITE.code } });
  });

  test("Close twice takes the request off once", async () => {
    const s = await screen("turnedOff");
    await s.send("closeStoppedLink");
    await s.send("reopenRequest", { ask: { ...ask("linkOff"), why: "turnedOff" } });
    await s.send("closeStoppedLink");
    expect(s.outputs.filter((o) => o.type === "cancelAsk")).toHaveLength(1);
  });

  test("Close with no stored ask emits nothing", async () => {
    const s = setup({ known: { kind: "stopped", why: "turnedOff" }, asked: () => undefined });
    await s.send("openLink", { text: LINK });
    await s.send("closeStoppedLink");
    expect(s.actor.state.name).toBe("noInviteOpen");
    expect(s.outputs).toEqual([]);
  });

  test("OK on the expired screen emits nothing with no row or a declined row", async () => {
    for (const asked of [() => undefined, () => ask("declined")]) {
      const s = setup({ asked });
      s.clock.advance(600_000);
      await s.send("openLink", { text: buildInviteLink({ ...INVITE, expiresAt: 600_000 }) });
      await s.send("closeStoppedLink");
      expect(s.actor.state.name).toBe("noInviteOpen");
      expect(s.outputs).toEqual([]);
    }
  });

  test("OK on the expired screen takes a dead row off the phone", async () => {
    const s = setup({ asked: () => ask("linkOff") });
    s.clock.advance(600_000);
    await s.send("openLink", { text: buildInviteLink({ ...INVITE, expiresAt: 600_000 }) });
    await s.send("closeStoppedLink");
    expect(s.outputs).toEqual([{ type: "cancelAsk", payload: { code: INVITE.code } }]);
  });

  test("Cancel request does nothing on a stopped screen", async () => {
    const s = await screen("turnedOff");
    await s.send("cancelRequest");
    expect(stoppedWhy(s.actor)).toBe("turnedOff");
    expect(s.outputs).toEqual([]);
  });

  test.each(REASONS)("a garbled paste keeps the screen for why %s", async (why) => {
    const s = await screen(why);
    await s.send("openLink", { text: "justus://join/not-a-link" });
    expect(stoppedWhy(s.actor)).toBe(why ?? "noReason");
    expect(payload(s)).toEqual({ ...UNNAMED, why });
  });

  test.each(REASONS)("an accept for another request opens the album over %s", async (why) => {
    const s = await screen(why);
    await s.send("requestAnswered", { code: "c".repeat(64), answer: "accepted", folderId: "f9" });
    expect(s.actor.state.name).toBe("joinedAlbum");
    expect(s.outputs.at(-1)).toEqual({ type: "openAlbum", payload: { folderId: "f9" } });
  });
});

describe("joiner design", () => {
  const changes: VizJson[] = [
    { code: INVITE.code, step: "youToUpdate" },
    { code: INVITE.code, step: "adminToAccept" },
    { code: INVITE.code, step: "gettingAlbum" },
    { code: INVITE.code, step: "cannotOpen" },
    { code: "c".repeat(64), step: "youToUpdate" },
    {
      code: INVITE.code,
      step: "adminToAccept",
      names: { album: "Spain 2026", ownerName: "Ada" },
    },
  ];
  const answers: Record<string, string>[] = [
    { code: INVITE.code, answer: "accepted", folderId: "f1" },
    { code: INVITE.code, answer: "declined" },
    { code: INVITE.code, answer: "linkOff" },
    { code: INVITE.code, answer: "linkOff", why: "expired" },
    { code: INVITE.code, answer: "linkOff", why: "turnedOff" },
    { code: INVITE.code, answer: "linkOff", why: "ended" },
    { code: INVITE.code, answer: "linkOff", why: "replaced" },
    { code: INVITE.code, answer: "linkOff", why: "albumDeleted" },
  ];
  const target = {
    machine: joinRequestMachine,
    // The extra input widened the search; the default 2000 runs no longer reach every state.
    fuzz: { iterations: 8000 },
    tests: [
      {
        name: "Maya opens Nils's link and asks",
        steps: [
          { kind: "event" as const, event: "openLink", payload: { text: LINK } },
          { kind: "event" as const, event: "askToJoin", payload: { keepAll: false } },
        ],
      },
      {
        name: "Maya pastes Nils's link and asks",
        steps: [{ kind: "event" as const, event: "askWithPastedLink", payload: { text: LINK } }],
      },
      {
        name: "Maya's ask meets a deleted album",
        steps: [
          { kind: "event" as const, event: "openLink", payload: { text: LINK } },
          { kind: "event" as const, event: "linkChecked", payload: { turnedOff: false } },
          { kind: "event" as const, event: "askToJoin", payload: { keepAll: false } },
          {
            kind: "event" as const,
            event: "requestAnswered",
            payload: { code: INVITE.code, answer: "linkOff", why: "albumDeleted" },
          },
        ],
      },
      {
        name: "Maya opens Nils's link after it ended",
        steps: [
          { kind: "advance" as const, ms: 600_000 },
          {
            kind: "event" as const,
            event: "openLink",
            payload: { text: buildInviteLink({ ...INVITE, expiresAt: 600_000 }) },
          },
        ],
      },
      {
        name: "Maya's link is replaced while she waits",
        steps: [
          { kind: "event" as const, event: "openLink", payload: { text: LINK } },
          { kind: "event" as const, event: "linkChecked", payload: { turnedOff: false } },
          { kind: "event" as const, event: "askToJoin", payload: { keepAll: false } },
          { kind: "event" as const, event: "requestSent", payload: undefined },
          {
            kind: "event" as const,
            event: "requestAnswered",
            payload: { code: INVITE.code, answer: "linkOff", why: "replaced" },
          },
        ],
      },
      {
        name: "Maya is declined and asks again",
        steps: [
          {
            kind: "event" as const,
            event: "reopenRequest",
            payload: { ask: ask("declined") },
          },
          { kind: "event" as const, event: "askAgain", payload: undefined },
        ],
      },
    ] as VizRun[],
    payloads: {
      askToJoin: [{ keepAll: false }, { keepAll: { mobileData: true } }],
      askWithPastedLink: [
        { text: LINK },
        { text: "nope" },
        { text: "" },
        { text: buildInviteLink({ ...INVITE, expiresAt: 1 }) },
        { text: `  ${LINK}  ` },
      ],
      openLink: [
        { text: LINK },
        { text: "nope" },
        { text: buildInviteLink({ ...INVITE, expiresAt: 1 }) },
      ],
      reopenRequest: [
        { ask: { ...ask("waiting") } },
        { ask: { ...ask("declined") } },
        { ask: { ...ask("declined"), declinedEarlier: true } },
        { ask: { ...ask("linkOff") } },
        { ask: { ...ask("linkOff"), why: "turnedOff" } },
        { ask: { ...ask("waiting"), whoMustUpdate: "you" } },
        { ask: { ...ask("waiting"), accepted: "gettingAlbum" } },
        { ask: { ...ask("waiting"), accepted: "cannotOpen" } },
      ],
      requestChanged: changes,
      requestAnswered: answers,
      linkChecked: [{ turnedOff: false }, { turnedOff: true }],
      requestFailed: [{ message: SEND_FAILED, detail: "x" }],
    },
  };
  // 8000 fuzz runs take seconds; a busy machine needs more than the default 5 s.
  test("has no design errors", { timeout: 30_000 }, () => {
    expectNoDesignErrors(target);
  });
  // The design target knows no albums, so only the unit tests above reach alreadyInAlbum.
  test("reaches every state a link to a new album can reach", { timeout: 30_000 }, () => {
    const { machine } = inspect(target);
    const states = machine.states.map((s) => s.id).filter((id) => id !== "alreadyInAlbum");
    expect(missedReach(machine, { states })).toEqual([]);
  });
});

test("Maya: closes the waiting screen and Nils accepts", async () => {
  const actor = await drive(async (send) => {
    await send("openLink", { text: LINK });
    await send("askToJoin");
    await send("closeWaiting");
    await send("requestAnswered", { code: INVITE.code, answer: "accepted", folderId: "f9" });
  });
  expect(actor.state.name).toBe("joinedAlbum");
});

test("Maya: closes the waiting screen and Nils declines", async () => {
  const actor = await drive(async (send) => {
    await send("openLink", { text: LINK });
    await send("askToJoin");
    await send("closeWaiting");
    await send("requestAnswered", { code: INVITE.code, answer: "declined" });
  });
  expect(actor.state.name).toBe("declinedByAdmin");
});

test("Ben opens a link Ada turned off and is told at Continue", async () => {
  const actor = await drive(
    async (send) => {
      await send("openLink", { text: LINK });
    },
    {
      port: {
        ask: async () => [undefined, {}],
        checkLink: async () => [undefined, { turnedOff: true }],
      },
    },
  );
  expect(stoppedWhy(actor)).toBe("turnedOff");
});

test("Ben opens a working link and is asked to join after the check", async () => {
  const actor = await drive(
    async (send) => {
      await send("openLink", { text: LINK });
    },
    {
      port: {
        ask: async () => [undefined, {}],
        checkLink: async () => [undefined, { turnedOff: false }],
      },
    },
  );
  expect(actor.state.name).toBe("decidingToAsk");
});

test("Maya waits, and Nils turns off his links", async () => {
  const actor = await drive(async (send) => {
    await send("openLink", { text: LINK });
    await send("askToJoin");
    await send("requestAnswered", { code: INVITE.code, answer: "linkOff", why: "turnedOff" });
  });
  expect(stoppedWhy(actor)).toBe("turnedOff");
});

test("Maya closes the waiting screen, and Nils turns off his links", async () => {
  const actor = await drive(async (send) => {
    await send("openLink", { text: LINK });
    await send("askToJoin");
    await send("closeWaiting");
    await send("requestAnswered", { code: INVITE.code, answer: "linkOff", why: "turnedOff" });
  });
  expect(stoppedWhy(actor)).toBe("turnedOff");
});

test("Ben's link was ended while he waited", async () => {
  const actor = await drive(async (send) => {
    await send("openLink", { text: LINK });
    await send("askToJoin");
    await send("requestAnswered", { code: INVITE.code, answer: "linkOff", why: "ended" });
  });
  expect(stoppedWhy(actor)).toBe("ended");
});

test("Maya waits, and Nils's phone says an older link was replaced", async () => {
  const actor = await drive(async (send) => {
    await send("openLink", { text: LINK });
    await send("askToJoin");
    await send("requestAnswered", { code: INVITE.code, answer: "linkOff", why: "replaced" });
  });
  expect(stoppedWhy(actor)).toBe("replaced");
});

test("Maya waits, and Nils deletes the album", async () => {
  const actor = await drive(async (send) => {
    await send("openLink", { text: LINK });
    await send("askToJoin");
    await send("requestAnswered", { code: INVITE.code, answer: "linkOff", why: "albumDeleted" });
  });
  expect(stoppedWhy(actor)).toBe("albumDeleted");
});

test("Maya waits, and Nils's older Justus gives no reason", async () => {
  const actor = await drive(async (send) => {
    await send("openLink", { text: LINK });
    await send("askToJoin");
    await send("requestAnswered", { code: INVITE.code, answer: "linkOff" });
  });
  expect(stoppedWhy(actor)).toBe("noReason");
});

test("Cy asks, Ada turns off the links, and Cy closes the dead request", async () => {
  const actor = await drive(async (send) => {
    await send("openLink", { text: LINK });
    await send("askToJoin");
    await send("requestAnswered", { code: INVITE.code, answer: "linkOff", why: "turnedOff" });
    await send("closeStoppedLink");
  });
  expect(actor.state.name).toBe("noInviteOpen");
});

test("Maya closes a stopped-link screen and taps her row again", async () => {
  const actor = await drive(async (send) => {
    await send("openLink", { text: LINK });
    await send("askToJoin");
    await send("requestAnswered", { code: INVITE.code, answer: "linkOff", why: "turnedOff" });
    await send("closeStoppedLink");
    await send("reopenRequest", { ask: { ...ROW("linkOff"), why: "turnedOff" } });
  });
  expect(stoppedWhy(actor)).toBe("turnedOff");
});

const OTHER_CODE = "c".repeat(64);

test("Maya asks on an older Justus, and is told to update first", async () => {
  const actor = await drive(async (send) => {
    await send("openLink", { text: LINK });
    await send("askToJoin");
    await send("requestChanged", { code: INVITE.code, step: "youToUpdate" });
  });
  expect(actor.state.name).toBe("waitingForYouToUpdate");
  expect(actor.snapshot().payload).toEqual(UNNAMED);
});

test("Maya updates and her request goes back to waiting for Nils", async () => {
  const actor = await drive(async (send) => {
    await send("openLink", { text: LINK });
    await send("askToJoin");
    await send("requestChanged", { code: INVITE.code, step: "youToUpdate" });
    await send("requestChanged", { code: INVITE.code, step: "adminToAccept" });
  });
  expect(actor.state.name).toBe("waitingForAdminToAccept");
});

test("Maya, told to update, cancels her request", async () => {
  const actor = await drive(async (send) => {
    await send("openLink", { text: LINK });
    await send("askToJoin");
    await send("requestChanged", { code: INVITE.code, step: "youToUpdate" });
    await send("cancelRequest");
  });
  expect(actor.state.name).toBe("noInviteOpen");
});

test("Nils accepts after both phones match", async () => {
  const actor = await drive(async (send) => {
    await send("openLink", { text: LINK });
    await send("askToJoin");
    await send("requestChanged", { code: INVITE.code, step: "youToUpdate" });
    await send("requestChanged", { code: INVITE.code, step: "adminToAccept" });
    await send("requestAnswered", { code: INVITE.code, answer: "accepted", folderId: "f1" });
  });
  expect(actor.state.name).toBe("joinedAlbum");
});

test("Maya is told Nils accepted while the album is on its way, then it opens", async () => {
  const joiner = await waitingSetup();
  await joiner.send("requestChanged", { code: INVITE.code, step: "gettingAlbum" });
  expect(joiner.actor.state.name).toBe("gettingAcceptedAlbum");
  await joiner.send("requestAnswered", { code: INVITE.code, answer: "accepted", folderId: "f1" });
  expect(joiner.actor.state.name).toBe("joinedAlbum");
});

test("Maya is told when Nils accepted but her phone cannot open the album, and cancels", async () => {
  const joiner = await waitingSetup();
  await joiner.send("requestChanged", { code: INVITE.code, step: "gettingAlbum" });
  await joiner.send("requestChanged", { code: INVITE.code, step: "cannotOpen" });
  expect(joiner.actor.state.name).toBe("acceptedButCannotOpen");
  await joiner.send("cancelRequest");
  expect(joiner.actor.state.name).toBe("noInviteOpen");
});

test.each([
  ["gettingAlbum", "gettingAcceptedAlbum"],
  ["cannotOpen", "acceptedButCannotOpen"],
] as const)(
  "tapping the row of a request that is %s opens its screen",
  async (accepted, screen) => {
    const actor = await drive(async (send) => {
      await send("reopenRequest", { ask: { ...ROW("waiting"), accepted } });
    });
    expect(actor.state.name).toBe(screen);
  },
);

test("a mark for another request leaves Maya's sheet alone", async () => {
  const actor = await drive(async (send) => {
    await send("openLink", { text: LINK });
    await send("askToJoin");
    await send("requestChanged", { code: OTHER_CODE, step: "youToUpdate" });
  });
  expect(actor.state.name).toBe("waitingForAdminToAccept");
});

test("reopening a marked row opens the update screen", async () => {
  const actor = await drive(async (send) => {
    await send("reopenRequest", { ask: { ...ROW("waiting"), whoMustUpdate: "you" } });
  });
  expect(actor.state.name).toBe("waitingForYouToUpdate");
});

describe("the mark that lands around the send", () => {
  test("a mark already on the stored ask opens the update screen after sending", async () => {
    const s = setup({
      asked: (code) =>
        code === INVITE.code ? { ...ROW("waiting"), whoMustUpdate: "you" } : undefined,
    });
    await s.send("openLink", { text: LINK });
    await s.send("askToJoin");
    expect(s.actor.state.name).toBe("waitingForYouToUpdate");
  });

  test("a known marked request opens the update screen from a link", async () => {
    const s = setup({
      known: { kind: "waiting" },
      asked: () => ({ ...ROW("waiting"), whoMustUpdate: "you" }),
    });
    await s.send("openLink", { text: LINK });
    expect(s.actor.state.name).toBe("waitingForYouToUpdate");
  });

  test("closing the update screen keeps the request", async () => {
    const s = await waitingSetup();
    await s.send("requestChanged", { code: INVITE.code, step: "youToUpdate" });
    await s.send("closeWaiting");
    expect(s.actor.state.name).toBe("noInviteOpen");
  });

  test("a decline on the update screen is final", async () => {
    const s = await waitingSetup();
    await s.send("requestChanged", { code: INVITE.code, step: "youToUpdate" });
    await s.send("requestAnswered", { code: INVITE.code, answer: "declined" });
    expect(s.actor.state.name).toBe("declinedByAdmin");
  });
});

describe("the update screen stays put", () => {
  async function onUpdateScreen() {
    const s = await waitingSetup();
    await s.send("requestChanged", { code: INVITE.code, step: "youToUpdate" });
    return s;
  }

  test("another request's answer changes nothing", async () => {
    const s = await onUpdateScreen();
    await s.send("requestAnswered", { code: "other", answer: "declined" });
    expect(s.actor.state.name).toBe("waitingForYouToUpdate");
  });

  test("an accept with no folder changes nothing", async () => {
    const s = await onUpdateScreen();
    await s.send("requestAnswered", { code: INVITE.code, answer: "accepted" });
    expect(s.actor.state.name).toBe("waitingForYouToUpdate");
  });

  test("another request's mark changes nothing", async () => {
    const s = await onUpdateScreen();
    await s.send("requestChanged", { code: "other", step: "adminToAccept" });
    expect(s.actor.state.name).toBe("waitingForYouToUpdate");
  });

  test("an unusable link keeps it", async () => {
    const s = await onUpdateScreen();
    await s.send("openLink", { text: "nope" });
    expect(s.actor.state.name).toBe("waitingForYouToUpdate");
  });
});

describe("pasted link: branches the review found untested", () => {
  test("a check that fails still sends the pasted request", async () => {
    const asks: JoinInvite[] = [];
    const s = setup({
      port: {
        checkLink: async () => [{ code: "X" }, null],
        ask: async (i) => (asks.push(i), [undefined, {}]),
      },
    });
    await s.send("askWithPastedLink", { text: LINK });
    await s.send("askToJoin", { keepAll: false });
    expect(s.actor.state.name).toBe("waitingForAdminToAccept");
    expect(asks).toEqual([{ ...UNNAMED, keepAll: false }]);
  });

  test("a check answer without turnedOff true still sends", async () => {
    const asks: JoinInvite[] = [];
    const s = setup({
      port: {
        checkLink: async () => [undefined, {}],
        ask: async (i) => (asks.push(i), [undefined, {}]),
      },
    });
    await s.send("askWithPastedLink", { text: LINK });
    await s.send("askToJoin", { keepAll: false });
    expect(s.actor.state.name).toBe("waitingForAdminToAccept");
    expect(asks).toHaveLength(1);
  });

  test("a mark on the stored ask opens the update screen after a pasted send", async () => {
    const s = setup({
      asked: (code) =>
        code === INVITE.code ? { ...ask("waiting"), whoMustUpdate: "you" } : undefined,
    });
    await s.send("askWithPastedLink", { text: LINK });
    await s.send("askToJoin", { keepAll: false });
    expect(s.actor.state.name).toBe("waitingForYouToUpdate");
  });

  test("a known marked request opens the update screen from the paste box", async () => {
    const s = setup({
      known: { kind: "waiting" },
      asked: () => ({ ...ask("waiting"), whoMustUpdate: "you" }),
    });
    await s.send("askWithPastedLink", { text: LINK });
    expect(s.actor.state.name).toBe("waitingForYouToUpdate");
  });

  test("after an album opened, the next pasted link is asked", async () => {
    const asks: JoinInvite[] = [];
    const other = { ...INVITE, code: "e".repeat(64) };
    const s = setup({
      known: (i) => (i.code === INVITE.code ? { kind: "member", folderId: "f1" } : { kind: "new" }),
      port: { ask: async (i) => (asks.push(i), [undefined, {}]) },
    });
    await s.send("askWithPastedLink", { text: LINK });
    expect(s.actor.state.name).toBe("alreadyInAlbum");
    await s.send("askWithPastedLink", { text: buildInviteLink(other) });
    await s.send("askToJoin", { keepAll: false });
    expect(s.actor.state.name).toBe("waitingForAdminToAccept");
    expect(asks).toEqual([
      { ...other, album: "", ownerName: "", linkAlbum: HINTS.album, keepAll: false },
    ]);
  });

  test("a garbled tapped link during the pasted check keeps the check", async () => {
    const s = setup({
      port: {
        checkLink: () => new Promise(() => {}),
        ask: async () => [undefined, {}],
      },
    });
    s.actor.send({ type: "askWithPastedLink", payload: { text: LINK } } as never);
    await new Promise((r) => setTimeout(r, 0));
    expect(s.actor.state.name).toBe("checkingPastedLink");
    s.actor.send({ type: "openLink", payload: { text: "nope" } } as never);
    await new Promise((r) => setTimeout(r, 0));
    expect(s.actor.state.name).toBe("checkingPastedLink");
    expect(payload(s)).toEqual(UNNAMED);
  });
});

describe("names come only from the Admin's phone", () => {
  test("an edited link names nobody on the question", async () => {
    const s = setup();
    await s.send("openLink", { text: LINK });
    expect(payload(s)).toEqual(UNNAMED);
    expect(JSON.stringify(payload(s))).not.toMatch(/Mallory/);
  });

  test("the request carries the link's album name, and a link without one carries none", async () => {
    const asks: JoinInvite[] = [];
    const port: JoinPort = { ask: async (i) => (asks.push(i), [undefined, {}]) };
    const s = setup({ port });
    await s.send("openLink", { text: LINK });
    await s.send("askToJoin");
    expect(asks).toEqual([UNNAMED]);
    const bare = setup({ port });
    await bare.send("openLink", { text: writeInviteLink({ ...INVITE, album: "", ownerName: "" }) });
    expect(payload(bare)).toEqual(ROW_UNNAMED);
  });

  test("the link's album name stays on the screen when the Admin's phone sends its names", async () => {
    const s = await waitingSetup();
    await s.send("requestChanged", {
      code: INVITE.code,
      step: "adminToAccept",
      names: { album: "Spain 2026", ownerName: "Ada" },
    });
    expect(payload(s)).toEqual(NAMED);
  });

  test("a request reopened after the sheet closed still has the link's album name", async () => {
    const s = await waitingSetup();
    await s.send("closeWaiting");
    await s.send("reopenRequest", { ask: linked("waiting") });
    expect(payload(s)).toEqual(NAMED);
  });

  test("a request closed and reopened from a row with no Admin name keeps the link's album name", async () => {
    const s = await waitingSetup();
    await s.send("closeWaiting");
    await s.send("reopenRequest", {
      ask: { ...ask("waiting"), albumName: "", ownerName: "", linkAlbum: HINTS.album },
    });
    expect(s.actor.state.name).toBe("waitingForAdminToAccept");
    expect(payload(s)).toEqual(UNNAMED);
  });

  test("after a restart, a waiting row with no Admin name reopens with the link's album name", async () => {
    const s = setup();
    await s.send("reopenRequest", {
      ask: { ...ask("waiting"), albumName: "", ownerName: "", linkAlbum: HINTS.album },
    });
    expect(s.actor.state.name).toBe("waitingForAdminToAccept");
    expect(payload(s)).toEqual(UNNAMED);
  });

  test("the waiting screen takes the names of the stored ask", async () => {
    const s = await waitingSetup({ asked: () => linked("waiting") });
    expect(payload(s)).toEqual(NAMED);
  });

  test("a pasted request takes the names of the stored ask", async () => {
    const s = setup({ asked: () => linked("waiting") });
    await s.send("askWithPastedLink", { text: LINK });
    await s.send("askToJoin", { keepAll: false });
    expect(s.actor.state.name).toBe("waitingForAdminToAccept");
    expect(payload(s)).toEqual({ ...NAMED, keepAll: false });
  });

  test("the waiting screen with no stored names stays unnamed", async () => {
    const s = await waitingSetup({});
    expect(payload(s)).toEqual(UNNAMED);
  });

  test.each(["waitingForAdminToAccept", "waitingForYouToUpdate"] as const)(
    "names heard for the open request replace the names in %s",
    async (name) => {
      const s = await waitingSetup();
      const step = name === "waitingForYouToUpdate" ? "youToUpdate" : "adminToAccept";
      await s.send("requestChanged", { code: INVITE.code, step });
      await s.send("requestChanged", {
        code: INVITE.code,
        step,
        names: { album: "Spain 2026", ownerName: "Ada" },
      });
      expect(s.actor.state.name).toBe(name);
      expect(payload(s)).toEqual(NAMED);
    },
  );

  test("names heard tell a watcher of the screen", async () => {
    const s = await waitingSetup();
    const seen: unknown[] = [];
    s.actor.on("change", { fn: (snap) => seen.push(snap.payload) });
    seen.length = 0;
    await s.send("requestChanged", {
      code: INVITE.code,
      step: "adminToAccept",
      names: { album: "Spain 2026", ownerName: "Ada" },
    });
    expect(seen).toEqual([NAMED]);
  });

  test("names heard for another request change nothing", async () => {
    const s = await waitingSetup();
    await s.send("requestChanged", {
      code: "c".repeat(64),
      step: "adminToAccept",
      names: { album: "Garden", ownerName: "Tom" },
    });
    expect(payload(s)).toEqual(UNNAMED);
  });

  test("names the Admin's phone sent while the request was going out show on the waiting screen", async () => {
    let stored: AskSummary | undefined;
    const s = await waitingSetup({
      port: {
        ask: async () => {
          stored = ask("waiting");
          return [undefined, {}];
        },
      },
      asked: () => stored,
    });
    expect(s.actor.state.name).toBe("waitingForAdminToAccept");
    expect(payload(s)).toEqual(NAMED);
  });

  test("a row with no names reopens unnamed", async () => {
    const s = setup();
    await s.send("reopenRequest", { ask: { ...ask("waiting"), albumName: "", ownerName: "" } });
    expect(payload(s)).toEqual(ROW_UNNAMED);
  });
});

describe("the link's album name after a decline that arrives with no sheet open", () => {
  test("Ask again keeps the link's album name, as a reopened row does", async () => {
    const asks: JoinInvite[] = [];
    const port: JoinPort = {
      ask: async (i) => (asks.push(i), [undefined, {}]),
      checkLink: async () => [undefined, { turnedOff: false }],
    };
    const s = await waitingSetup({ port, asked: () => linked("waiting") });
    await s.send("closeWaiting");
    await s.send("requestAnswered", { code: INVITE.code, answer: "declined" });
    expect(s.actor.state.name).toBe("declinedByAdmin");
    expect(payload(s)).toEqual(NAMED);
    await s.send("askAgain");
    expect(asks.at(-1)).toMatchObject({ linkAlbum: HINTS.album });
    expect(payload(s)).toMatchObject({ linkAlbum: HINTS.album });
  });
});

describe("the link's album name when the same invite is opened again", () => {
  test("a later link without a name does not erase the earlier one", async () => {
    const s = setup({ asked: () => linked("waiting") });
    await s.send("openLink", { text: LINK });
    await s.send("openLink", { text: writeInviteLink({ ...INVITE, album: "", ownerName: "" }) });
    await s.send("reopenRequest", { ask: linked("declined") });
    expect(payload(s)).toEqual(NAMED);
  });

  test("Ask again after a decline with the sheet open sends the link's album name", async () => {
    const asks: JoinInvite[] = [];
    const port: JoinPort = {
      ask: async (i) => (asks.push(i), [undefined, {}]),
      checkLink: async () => [undefined, { turnedOff: false }],
    };
    const s = await waitingSetup({ port, asked: () => linked("waiting") });
    await s.send("requestAnswered", { code: INVITE.code, answer: "declined" });
    await s.send("askAgain");
    expect(asks.at(-1)).toMatchObject({ linkAlbum: HINTS.album });
  });
});

describe("asks the machine sent", () => {
  const heldPage = () =>
    createDriver(
      {
        id: "joinRequest",
        create: () => {
          const clock = VirtualClock();
          return { actor: joinRequestMachine.create({ clock }), clock };
        },
      },
      { effectMode: "held" },
    );
  const toClosedWaiting = [
    { kind: "event", event: "openLink", payload: { text: LINK } },
    { kind: "event", event: "linkChecked", payload: { turnedOff: false } },
    { kind: "event", event: "askToJoin", payload: {} },
    { kind: "event", event: "requestSent", payload: {} },
    { kind: "event", event: "closeWaiting", payload: {} },
  ] as const;

  test.each([
    [{ answer: "declined" }, "declinedByAdmin"],
    [{ answer: "linkOff", why: "turnedOff" }, "linkStopped"],
  ])(
    "an answer %j after the waiting screen closed plays on a page that holds effects",
    (answer, end) => {
      const driver = heldPage();
      let live = driver.reset();
      for (const step of toClosedWaiting) live = driver.step(step as never);
      live = driver.step({
        kind: "event",
        event: "requestAnswered",
        payload: { code: INVITE.code, ...answer },
      } as never);
      expect(live.state).toBe(end);
    },
  );

  test("a pasted link's ask is answered after the waiting screen closed", async () => {
    const session = setup();
    await session.send("askWithPastedLink", { text: LINK });
    await session.send("askToJoin", { keepAll: false });
    await session.send("closeWaiting");
    await session.send("requestAnswered", { code: INVITE.code, answer: "declined" });
    expect(session.actor.state.name).toBe("declinedByAdmin");
  });

  test("Ask again from a tapped row is answered after the waiting screen closed", async () => {
    const session = setup();
    await session.send("reopenRequest", { ask: ask("declined") });
    await session.send("askAgain");
    await session.send("closeWaiting");
    await session.send("requestAnswered", { code: INVITE.code, answer: "declined" });
    expect(session.actor.state.name).toBe("declinedTwiceByAdmin");
  });

  test("an asked passed in wins over the machine's own asks", async () => {
    const s = await waitingSetup({ asked: () => undefined });
    await s.send("closeWaiting");
    await s.send("requestAnswered", { code: INVITE.code, answer: "declined" });
    expect(s.actor.state.name).toBe("noInviteOpen");
  });
});

describe("join routing state", () => {
  const feeders: { name: string; steps: [string, unknown][] }[] = [
    { name: "a link opened", steps: [["openLink", { text: LINK }]] },
    { name: "an unusable link opened", steps: [["openLink", { text: "nope" }]] },
    { name: "a link pasted", steps: [["askWithPastedLink", { text: LINK }]] },
    { name: "a waiting row reopened", steps: [["reopenRequest", { ask: ask("waiting") }]] },
    { name: "a declined row reopened", steps: [["reopenRequest", { ask: ask("declined") }]] },
    {
      name: "a link held through the welcome",
      steps: [
        ["welcomeStarted", undefined],
        ["openLink", { text: LINK }],
        ["welcomeEnded", undefined],
      ],
    },
    {
      name: "an accept with no sheet open",
      steps: [["requestAnswered", { code: INVITE.code, answer: "accepted", folderId: "f1" }]],
    },
    {
      name: "a decline with no sheet open",
      steps: [["requestAnswered", { code: INVITE.code, answer: "declined" }]],
    },
  ];

  for (const feeder of feeders) {
    test(`${feeder.name} never shows the routing state`, async () => {
      const session = setup();
      const changed: string[] = [];
      session.actor.on("change", { fn: (snapshot) => changed.push(snapshot.path[0]) });
      for (const [event, input] of feeder.steps) await session.send(event, input);
      expect(changed).not.toContain("choosingWhichScreenToShow");
      expect(session.actor.state.name).not.toBe("choosingWhichScreenToShow");
    });
  }

  test("an unusable link on checkingLink keeps the running check", () => {
    let checks = 0;
    const port: JoinPort = {
      ask: () => Promise.resolve([undefined, {}]),
      checkLink: () => {
        checks += 1;
        return new Promise(() => {});
      },
    };
    const session = setup({ port });
    session.actor.send({ type: "openLink", payload: { text: LINK } } as never);
    session.actor.send({ type: "openLink", payload: { text: "nope" } } as never);
    expect(session.actor.state.name).toBe("checkingLink");
    expect(error(session)).toBe(GARBLED_LINK);
    expect(checks).toBe(1);
  });
});
