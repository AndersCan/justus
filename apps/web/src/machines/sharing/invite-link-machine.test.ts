import { VirtualClock } from "@mantaq/core";
import { recordRuns } from "@mantaq/inspect/record";
import { expectAllStatesReached, expectNoDesignErrors } from "@mantaq/inspect";
import { onOutput } from "@mantaq/sugar";
import { describe, expect, test } from "vite-plus/test";
import {
  inviteLinkMachine,
  linkKindOf,
  VALID_FOR_MS,
  type InviteLinkPort,
  type ValidFor,
} from "./invite-link-machine";
import type { Reply } from "../actor-utils";

const FOLDER = "f".repeat(64);
const CODE = "c".repeat(64);

const savingPort = (saved: [string, number][]): InviteLinkPort => ({
  turnOff: async () => [null, {}],
  endLink: async () => [null, { ok: true }],
  saveLinkTime: async (folderId, at) => {
    saved.push([folderId, at]);
    return [null, { ok: true }];
  },
});

function setup(port?: InviteLinkPort) {
  const clock = VirtualClock();
  const actor = inviteLinkMachine.create({ clock, ...(port ? { port } : {}) });
  return { clock, actor };
}

const context = (actor: ReturnType<typeof setup>["actor"]) =>
  actor.snapshot().context as {
    folderId: string;
    validFor: ValidFor;
    offCode: string;
    gone?: { folderId: string; why: string };
    lastExpiresAt: number;
  };
const expiresAt = (actor: ReturnType<typeof setup>["actor"]) =>
  (actor.snapshot().payload as { expiresAt: number }).expiresAt;

describe("invite link machine", () => {
  test("starts with no link and a 1 day choice", () => {
    const { actor } = setup();
    expect(actor.state.name).toBe("noLinkYet");
    expect(context(actor)).toEqual({
      folderId: "",
      validFor: "1d",
      offCode: "",
      lastExpiresAt: 0,
    });
  });

  test.each([
    ["10m", 600_000],
    ["1h", 3_600_000],
    ["1d", 86_400_000],
    ["7d", 604_800_000],
  ] as [ValidFor, number][])("validFor %s ends after %i ms", async (validFor, ms) => {
    const { clock, actor } = setup();
    clock.advance(1_000);
    actor.send({ type: "chooseLinkTime", payload: { folderId: FOLDER, validFor } });
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    await actor.settled();
    expect(VALID_FOR_MS[validFor]).toBe(ms);
    expect(actor.state.name).toBe("linkMade");
    expect(context(actor).folderId).toBe(FOLDER);
    expect(expiresAt(actor)).toBe(1_000 + ms);
    clock.advance(ms - 1_000);
    await actor.settled();
    expect(actor.state.name).toBe("linkMade");
    clock.advance(1_000);
    await actor.settled();
    expect(actor.state.name).toBe("noLinkYet");
    expect(context(actor).validFor).toBe("1d");
  });

  test("the end time is a whole second", async () => {
    const { clock, actor } = setup();
    clock.advance(1_234);
    actor.send({ type: "chooseLinkTime", payload: { folderId: FOLDER, validFor: "10m" } });
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    await actor.settled();
    expect(expiresAt(actor)).toBe(601_000);
  });

  test("createLink for the same album while a link is made changes nothing", async () => {
    const { clock, actor } = setup();
    actor.send({ type: "chooseLinkTime", payload: { folderId: FOLDER, validFor: "1h" } });
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    await actor.settled();
    const first = expiresAt(actor);
    clock.advance(60_000);
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    await actor.settled();
    expect(actor.state.name).toBe("linkMade");
    expect(expiresAt(actor)).toBe(first);
    expect(context(actor).folderId).toBe(FOLDER);
  });

  test("a link for another album gets the time picked for it", async () => {
    const { clock, actor } = setup();
    const other = "e".repeat(64);
    actor.send({ type: "chooseLinkTime", payload: { folderId: FOLDER, validFor: "7d" } });
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    await actor.settled();
    clock.advance(60_000);
    actor.send({ type: "chooseLinkTime", payload: { folderId: other, validFor: "10m" } });
    actor.send({ type: "createLink", payload: { folderId: other, code: CODE } });
    await actor.settled();
    expect(actor.state.name).toBe("linkMade");
    expect(context(actor).folderId).toBe(other);
    expect(expiresAt(actor)).toBe(60_000 + VALID_FOR_MS["10m"]);
    clock.advance(VALID_FOR_MS["10m"]);
    await actor.settled();
    expect(actor.state.name).toBe("noLinkYet");
  });

  test("making a link saves its time once, and not again for the same album", async () => {
    const saved: [string, number][] = [];
    const { actor } = setup(savingPort(saved));
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    await actor.settled();
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    await actor.settled();
    expect(saved).toEqual([[FOLDER, expiresAt(actor)]]);
  });

  test("a link for another album saves that album's time", async () => {
    const saved: [string, number][] = [];
    const { actor } = setup(savingPort(saved));
    const other = "e".repeat(64);
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    await actor.settled();
    actor.send({ type: "createLink", payload: { folderId: other, code: CODE } });
    await actor.settled();
    expect(saved.map(([id]) => id)).toEqual([FOLDER, other]);
    expect(saved[1]?.[1]).toBe(expiresAt(actor));
  });

  test("a failing save goes back to noLinkYet and says so", async () => {
    const { actor } = setup({
      ...savingPort([]),
      saveLinkTime: async () => [new Error("no"), null],
    });
    const seen = outputs(actor);
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    await actor.settled();
    expect(actor.state.name).toBe("noLinkYet");
    expect(seen).toContain("linkNotSaved");
  });

  test("while the save is pending the link is not made yet", async () => {
    let finish: (v: Reply<unknown>) => void = () => {};
    const { actor } = setup({
      ...savingPort([]),
      saveLinkTime: () => new Promise((r) => (finish = r)),
    });
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    await Promise.resolve();
    expect(actor.state.name).toBe("savingLinkTime");
    finish([null, { ok: true }]);
    await actor.settled();
    expect(actor.state.name).toBe("linkMade");
  });

  test("a save that throws counts as a failure", async () => {
    const { actor } = setup({
      ...savingPort([]),
      saveLinkTime: async () => {
        throw new Error("boom");
      },
    });
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    await actor.settled();
    expect(actor.state.name).toBe("noLinkYet");
  });

  test("an empty folderId while a link is made changes nothing", async () => {
    const { actor } = setup();
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    await actor.settled();
    const first = expiresAt(actor);
    actor.send({ type: "createLink", payload: { folderId: "", code: CODE } });
    await actor.settled();
    expect(expiresAt(actor)).toBe(first);
    expect(context(actor).folderId).toBe(FOLDER);
  });

  test("an unknown validFor is ignored", async () => {
    const { actor } = setup();
    actor.send({
      type: "chooseLinkTime",
      payload: { folderId: FOLDER, validFor: "forever" as ValidFor },
    });
    await actor.settled();
    expect(context(actor).validFor).toBe("1d");
  });

  test("an empty folderId does nothing", async () => {
    const { actor } = setup();
    actor.send({ type: "createLink", payload: { folderId: "", code: CODE } });
    await actor.settled();
    expect(actor.state.name).toBe("noLinkYet");
    expect(context(actor).folderId).toBe("");
  });

  test("choosing a time while a link is made keeps that link's end time", async () => {
    const { actor } = setup();
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    await actor.settled();
    const first = expiresAt(actor);
    actor.send({ type: "chooseLinkTime", payload: { folderId: FOLDER, validFor: "7d" } });
    await actor.settled();
    expect(actor.state.name).toBe("linkMade");
    expect(expiresAt(actor)).toBe(first);
    expect(context(actor).folderId).toBe(FOLDER);
  });
});

const OTHER = "e".repeat(64);
const NEW_CODE = "d".repeat(64);
const turnOff = (actor: ReturnType<typeof setup>["actor"], folderId = FOLDER, code = CODE) =>
  actor.send({ type: "turnOffLink", payload: { folderId, code } });
const outputs = (actor: ReturnType<typeof setup>["actor"]) => {
  const seen: string[] = [];
  onOutput(actor, (e) => seen.push(e.type));
  return seen;
};

/** A port whose saves wait until the test answers them, in order. */
function heldSaves() {
  const saved: number[] = [];
  const answers: ((outcome: Reply<unknown>) => void)[] = [];
  const port: InviteLinkPort = {
    turnOff: async () => [null, {}],
    endLink: async () => [null, {}],
    saveLinkTime: (_folderId, at) => {
      saved.push(at);
      return new Promise((resolve) => answers.push(resolve));
    },
  };
  const answer = async (index: number, outcome: Reply<unknown>) => {
    answers[index]?.(outcome);
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { saved, port, answer };
}
const SAVED: Reply<unknown> = [null, { ok: true }];

describe("a time picked while the link's time saves", () => {
  test("is saved after the first save, and the link works for it", async () => {
    const { saved, port, answer } = heldSaves();
    const { clock, actor } = setup(port);
    const states: string[] = [];
    actor.on("transition", { fn: (t) => t.transitioned && states.push(t.to) });
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    actor.send({ type: "chooseLinkTime", payload: { folderId: FOLDER, validFor: "7d" } });
    clock.advance(2_000);
    await answer(0, SAVED);
    expect(actor.state.name).toBe("savingLinkTime");
    expect(saved).toEqual([VALID_FOR_MS["1d"], 2_000 + VALID_FOR_MS["7d"]]);
    await answer(1, SAVED);
    expect(actor.state.name).toBe("linkMade");
    expect(expiresAt(actor)).toBe(2_000 + VALID_FOR_MS["7d"]);
    expect(states).toEqual(["savingLinkTime", "savingLinkTime", "linkMade"]);
  });

  test("turning the links off while the time saves makes no link, and a late answer changes nothing", async () => {
    const { saved, port, answer } = heldSaves();
    const { actor } = setup(port);
    const seen = outputs(actor);
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    actor.send({ type: "chooseLinkTime", payload: { folderId: FOLDER, validFor: "7d" } });
    turnOff(actor);
    await actor.settled();
    expect(actor.state.name).toBe("noLinkYet");
    expect(context(actor)).toEqual({
      folderId: FOLDER,
      validFor: "1d",
      pickedFor: FOLDER,
      offCode: CODE,
      gone: { folderId: FOLDER, why: "turnedOff" },
      lastExpiresAt: VALID_FOR_MS["1d"],
    });
    expect(seen).toEqual(["linkTurnedOff"]);
    await answer(0, SAVED);
    expect(actor.state.name).toBe("noLinkYet");
    expect(saved).toHaveLength(1);
  });
});

describe("turning off links", () => {
  const ok: InviteLinkPort = {
    ...savingPort([]),
    turnOff: async () => [null, { invite: { code: NEW_CODE } }],
  };
  const failing: InviteLinkPort = {
    ...savingPort([]),
    turnOff: async () => [new Error("no"), null],
  };

  test("from linkMade it goes to noLinkYet and remembers the turned-off code", async () => {
    const { actor } = setup(ok);
    const seen = outputs(actor);
    actor.send({ type: "chooseLinkTime", payload: { folderId: FOLDER, validFor: "7d" } });
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    await actor.settled();
    turnOff(actor);
    await actor.settled();
    expect(actor.state.name).toBe("noLinkYet");
    expect(context(actor)).toEqual({
      folderId: FOLDER,
      validFor: "1d",
      pickedFor: FOLDER,
      offCode: CODE,
      gone: { folderId: FOLDER, why: "turnedOff" },
      lastExpiresAt: VALID_FOR_MS["7d"],
    });
    expect(seen).toContain("linkTurnedOff");
  });

  test("from noLinkYet it also turns off", async () => {
    const { actor } = setup(ok);
    turnOff(actor);
    await actor.settled();
    expect(actor.state.name).toBe("noLinkYet");
    expect(context(actor).offCode).toBe(CODE);
  });

  test("a failure goes back to the same link and says so", async () => {
    const { clock, actor } = setup(failing);
    const seen = outputs(actor);
    clock.advance(1_000);
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    await actor.settled();
    const first = expiresAt(actor);
    turnOff(actor);
    await actor.settled();
    expect(actor.state.name).toBe("linkMade");
    expect(expiresAt(actor)).toBe(first);
    expect(context(actor).offCode).toBe("");
    expect(seen).toContain("turnOffFailed");
  });

  test("a failure from noLinkYet stays noLinkYet", async () => {
    const { actor } = setup(failing);
    turnOff(actor);
    await actor.settled();
    expect(actor.state.name).toBe("noLinkYet");
  });

  test("a port that throws counts as a failure", async () => {
    const { actor } = setup({
      ...savingPort([]),
      turnOff: async () => {
        throw new Error("boom");
      },
    });
    const seen = outputs(actor);
    turnOff(actor);
    await actor.settled();
    expect(actor.state.name).toBe("noLinkYet");
    expect(seen).toContain("turnOffFailed");
  });

  test("turning off album B keeps album A's link", async () => {
    const { actor } = setup(ok);
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    await actor.settled();
    const first = expiresAt(actor);
    turnOff(actor, OTHER, NEW_CODE);
    await actor.settled();
    expect(actor.state.name).toBe("linkMade");
    expect(context(actor).folderId).toBe(FOLDER);
    expect(expiresAt(actor)).toBe(first);
    expect(codeOf(actor)).toBe(CODE);
  });

  test("turning off remembers the album until a link is made for it", async () => {
    const { actor } = setup(ok);
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    await actor.settled();
    turnOff(actor);
    await actor.settled();
    expect(context(actor).gone?.folderId).toBe(FOLDER);
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    await actor.settled();
    expect(actor.state.name).toBe("noLinkYet");
    expect(context(actor).gone?.folderId).toBe(FOLDER);
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: NEW_CODE } });
    await actor.settled();
    expect(actor.state.name).toBe("linkMade");
    expect(context(actor).gone).toBeUndefined();
  });

  test("turning off album B while A's link is shown remembers B", async () => {
    const { actor } = setup(ok);
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    await actor.settled();
    turnOff(actor, OTHER, NEW_CODE);
    await actor.settled();
    expect(actor.state.name).toBe("linkMade");
    expect(context(actor).folderId).toBe(FOLDER);
    expect(context(actor).gone?.folderId).toBe(OTHER);
    actor.send({ type: "createLink", payload: { folderId: OTHER, code: CODE } });
    await actor.settled();
    expect(actor.state.name).toBe("linkMade");
    expect(context(actor).folderId).toBe(OTHER);
    expect(context(actor).gone).toBeUndefined();
  });

  test("createLink with the turned-off code stays put", async () => {
    const { actor } = setup(ok);
    turnOff(actor);
    await actor.settled();
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    await actor.settled();
    expect(actor.state.name).toBe("noLinkYet");
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: NEW_CODE } });
    await actor.settled();
    expect(actor.state.name).toBe("linkMade");
  });

  test("a link that ended while turning off flips to noLinkYet", async () => {
    let release: () => void = () => {};
    const slow: InviteLinkPort = {
      ...savingPort([]),
      turnOff: () => new Promise((resolve) => (release = () => resolve([new Error("x"), null]))),
    };
    const { clock, actor } = setup(slow);
    actor.send({ type: "chooseLinkTime", payload: { folderId: FOLDER, validFor: "10m" } });
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    await actor.settled();
    turnOff(actor);
    expect(actor.state.name).toBe("turningOffLinks");
    clock.advance(VALID_FOR_MS["10m"] + 1_000);
    release();
    await actor.settled();
    clock.advance(0);
    await actor.settled();
    expect(actor.state.name).toBe("noLinkYet");
  });

  test("an empty folderId or code is ignored", async () => {
    const { actor } = setup(ok);
    turnOff(actor, "", CODE);
    turnOff(actor, FOLDER, "");
    await actor.settled();
    expect(actor.state.name).toBe("noLinkYet");
    expect(context(actor).offCode).toBe("");
  });
});

const codeOf = (actor: ReturnType<typeof setup>["actor"]) =>
  (actor.snapshot().payload as { code: string }).code;
describe("the code a shown link carries", () => {
  async function shown() {
    const saved: [string, number][] = [];
    const { actor } = setup(savingPort(saved));
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    await actor.settled();
    return { actor, saved };
  }

  test("a new code for the same album saves a new time", async () => {
    const { actor, saved } = await shown();
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: NEW_CODE } });
    await actor.settled();
    expect(actor.state.name).toBe("linkMade");
    expect(codeOf(actor)).toBe(NEW_CODE);
    expect(saved).toHaveLength(2);
  });

  test("a failed turn-off restores the link with its code, so Copy saves no new time", async () => {
    const saved: [string, number][] = [];
    const { actor } = setup({
      ...savingPort(saved),
      turnOff: async () => [new Error("no"), null],
    });
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    await actor.settled();
    turnOff(actor, FOLDER, CODE);
    await actor.settled();
    expect(actor.state.name).toBe("linkMade");
    expect(codeOf(actor)).toBe(CODE);
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    await actor.settled();
    expect(saved).toHaveLength(1);
  });
});

const make = recordRuns(inviteLinkMachine);

test("Nils picks 1 hour, sends the link, and the panel offers the picker again once it ends", async () => {
  const clock = VirtualClock();
  const actor = make.create({ clock });
  actor.send({ type: "chooseLinkTime", payload: { folderId: FOLDER, validFor: "1h" } });
  actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
  await actor.settled();
  expect(actor.state.name).toBe("linkMade");
  clock.advance(VALID_FOR_MS["1h"]);
  await actor.settled();
  expect(actor.state.name).toBe("noLinkYet");
});

test("Nils taps Copy, picks 7 days while the link's time saves, and the link works for 7 days", async () => {
  const actor = make.create({ clock: VirtualClock() });
  actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
  actor.send({ type: "chooseLinkTime", payload: { folderId: FOLDER, validFor: "7d" } });
  await actor.settled();
  expect(actor.state.name).toBe("linkMade");
  expect(expiresAt(actor)).toBe(VALID_FOR_MS["7d"]);
});

test("Nils turns off the links he sent", async () => {
  const actor = make.create({
    clock: VirtualClock(),
    port: { ...savingPort([]), turnOff: async () => [null, { invite: { code: NEW_CODE } }] },
  });
  actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
  await actor.settled();
  actor.send({ type: "turnOffLink", payload: { folderId: FOLDER, code: CODE } });
  await actor.settled();
  expect(actor.state.name).toBe("noLinkYet");
});

test("Nils turns off the links, it fails, and his link stays shown", async () => {
  const actor = make.create({ clock: VirtualClock() });
  actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
  await actor.settled();
  actor.send({ type: "turnOffLink", payload: { folderId: FOLDER, code: CODE } });
  actor.inject({ type: "linksNotOff" });
  await actor.settled();
  expect(actor.state.name).toBe("linkMade");
});

const endingPort = (ended: [string, number][], fail = false): InviteLinkPort => ({
  ...savingPort([]),
  endLink: async (folderId, endsAt) => {
    ended.push([folderId, endsAt]);
    return fail ? [new Error("no"), null] : [null, { ok: true }];
  },
});

const okTurnOff: InviteLinkPort = {
  ...savingPort([]),
  turnOff: async () => [null, { invite: { code: NEW_CODE } }],
};

describe("more than one link", () => {
  test("createLink for an extra link while a link works saves a second end time", async () => {
    const saved: [string, number][] = [];
    const { actor } = setup(savingPort(saved));
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    await actor.settled();
    actor.send({ type: "chooseLinkTime", payload: { folderId: FOLDER, validFor: "7d" } });
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE, isExtra: true } });
    await actor.settled();
    expect(saved).toEqual([
      [FOLDER, VALID_FOR_MS["1d"]],
      [FOLDER, VALID_FOR_MS["7d"]],
    ]);
    expect(actor.state.name).toBe("linkMade");
    expect(expiresAt(actor)).toBe(VALID_FOR_MS["7d"]);
  });

  test("two links of the same time made together end a second apart", async () => {
    const saved: [string, number][] = [];
    const { actor } = setup(savingPort(saved));
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE, isExtra: true } });
    await actor.settled();
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE, isExtra: true } });
    await actor.settled();
    expect(saved.map(([, at]) => at)).toEqual([VALID_FOR_MS["1d"], VALID_FOR_MS["1d"] + 1000]);
  });

  test("a shorter link after a longer one keeps its own time", async () => {
    const { actor } = setup();
    actor.send({ type: "chooseLinkTime", payload: { folderId: FOLDER, validFor: "7d" } });
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE, isExtra: true } });
    await actor.settled();
    actor.send({ type: "chooseLinkTime", payload: { folderId: FOLDER, validFor: "10m" } });
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE, isExtra: true } });
    await actor.settled();
    expect(expiresAt(actor)).toBe(VALID_FOR_MS["10m"]);
  });

  test("createLink for an extra link with no album or the turned-off code does nothing", async () => {
    const { actor } = setup(okTurnOff);
    actor.send({ type: "createLink", payload: { folderId: "", code: CODE, isExtra: true } });
    await actor.settled();
    expect(actor.state.name).toBe("noLinkYet");
    turnOff(actor);
    await actor.settled();
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE, isExtra: true } });
    await actor.settled();
    expect(actor.state.name).toBe("noLinkYet");
  });

  test("createLink for an extra link while the time saves is ignored", async () => {
    const saved: [string, number][] = [];
    const { actor } = setup(savingPort(saved));
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE, isExtra: true } });
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE, isExtra: true } });
    await actor.settled();
    expect(saved).toHaveLength(1);
  });
});

describe("ending one link", () => {
  const link = { folderId: FOLDER, madeAt: 0, endsAt: VALID_FOR_MS["7d"] };

  async function withLink(port: InviteLinkPort) {
    const s = setup(port);
    s.actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    await s.actor.settled();
    return s;
  }

  test("ending another row keeps the shown link", async () => {
    const ended: [string, number][] = [];
    const { actor } = await withLink(endingPort(ended));
    const seen = outputs(actor);
    actor.send({ type: "endLink", payload: link });
    await actor.settled();
    expect(ended).toEqual([[FOLDER, link.endsAt]]);
    expect(actor.state.name).toBe("linkMade");
    expect(expiresAt(actor)).toBe(VALID_FOR_MS["1d"]);
    expect(seen).toContain("linkEnded");
  });

  test("ending the shown link goes to noLinkYet and keeps the picked time", async () => {
    const { actor } = await withLink(endingPort([]));
    actor.send({ type: "chooseLinkTime", payload: { folderId: FOLDER, validFor: "1h" } });
    actor.send({ type: "endLink", payload: { ...link, endsAt: VALID_FOR_MS["1d"] } });
    await actor.settled();
    expect(actor.state.name).toBe("noLinkYet");
    expect(context(actor).validFor).toBe("1h");
  });

  test("ending a link with no link shown ends it and stays noLinkYet", async () => {
    const ended: [string, number][] = [];
    const { actor } = setup(endingPort(ended));
    actor.send({ type: "endLink", payload: link });
    await actor.settled();
    expect(ended).toHaveLength(1);
    expect(actor.state.name).toBe("noLinkYet");
  });

  test("a failure goes back to the shown link and says so", async () => {
    const { actor } = await withLink(endingPort([], true));
    const seen = outputs(actor);
    actor.send({ type: "endLink", payload: link });
    await actor.settled();
    expect(actor.state.name).toBe("linkMade");
    expect(expiresAt(actor)).toBe(VALID_FOR_MS["1d"]);
    expect(seen).toContain("endLinkFailed");
    expect(seen).not.toContain("linkEnded");
  });

  test("a failure with no link shown stays noLinkYet", async () => {
    const { actor } = setup(endingPort([], true));
    actor.send({ type: "endLink", payload: link });
    await actor.settled();
    expect(actor.state.name).toBe("noLinkYet");
  });

  test("no album is ignored, and so is endLink while the time saves", async () => {
    const ended: [string, number][] = [];
    const { actor } = setup(endingPort(ended));
    actor.send({ type: "endLink", payload: { ...link, folderId: "" } });
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    actor.send({ type: "endLink", payload: link });
    await actor.settled();
    expect(ended).toEqual([]);
    expect(actor.state.name).toBe("linkMade");
  });
});

test("Ada makes a second link while the first works", async () => {
  const actor = make.create({ clock: VirtualClock() });
  actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
  await actor.settled();
  actor.send({ type: "chooseLinkTime", payload: { folderId: FOLDER, validFor: "7d" } });
  actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE, isExtra: true } });
  await actor.settled();
  expect(expiresAt(actor)).toBe(VALID_FOR_MS["7d"]);
});

test("Ada ends one of her links", async () => {
  const actor = make.create({ clock: VirtualClock() });
  actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
  await actor.settled();
  actor.send({ type: "endLink", payload: { folderId: FOLDER, endsAt: 5000 } });
  await actor.settled();
  expect(actor.state.name).toBe("linkMade");
});

test("Ending a link fails and it stays", async () => {
  const actor = make.create({ clock: VirtualClock(), port: endingPort([], true) });
  actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
  await actor.settled();
  actor.send({ type: "endLink", payload: { folderId: FOLDER, endsAt: 5000 } });
  await actor.settled();
  expect(actor.state.name).toBe("linkMade");
});

const designPayloads = {
  chooseLinkTime: (["10m", "1h", "1d", "7d"] as const).map((validFor) => ({
    folderId: FOLDER,
    validFor,
  })),
  createLink: [
    { folderId: FOLDER, code: CODE, isExtra: false },
    { folderId: FOLDER, code: CODE, isExtra: true },
  ],
  endLink: [{ folderId: FOLDER, endsAt: 1000 }],
  turnOffLink: [{ folderId: FOLDER, code: CODE }],
  linksOff: [{}],
  linksNotOff: [{}],
};

describe("invite link design", () => {
  test("has no design errors", () => {
    expectNoDesignErrors({ machine: inviteLinkMachine, payloads: designPayloads });
  });
  test("reaches every state", () => {
    expectAllStatesReached({ machine: inviteLinkMachine, payloads: designPayloads });
  });
});

describe("linkKindOf", () => {
  test.each(Object.keys(VALID_FOR_MS) as ValidFor[])(
    "names %s from its span, also a second short",
    (kind) => {
      expect(linkKindOf({ madeAt: 5_000, endsAt: 5_000 + VALID_FOR_MS[kind] })).toBe(kind);
      expect(linkKindOf({ madeAt: 5_000, endsAt: 5_000 + VALID_FOR_MS[kind] - 999 })).toBe(kind);
    },
  );

  test("names nothing for a span that fits no kind", () => {
    expect(linkKindOf({ madeAt: 5_000, endsAt: 5_000 + 30 * 60_000 })).toBeUndefined();
    expect(linkKindOf({ madeAt: 5_000, endsAt: 5_000 })).toBeUndefined();
    expect(linkKindOf({ madeAt: 5_000, endsAt: 1_000 })).toBeUndefined();
  });
});

describe("more than one link, at the edges", () => {
  test("three links of the same time made in one second get three ends", async () => {
    const saved: [string, number][] = [];
    const { actor } = setup(savingPort(saved));
    for (let i = 0; i < 3; i++) {
      actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE, isExtra: true } });
      await actor.settled();
    }
    expect(new Set(saved.map(([, at]) => at)).size).toBe(3);
  });

  test("a time picked while saving, then another link in that second, gets its own end", async () => {
    const saved: [string, number][] = [];
    const { actor } = setup(savingPort(saved));
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    actor.send({ type: "chooseLinkTime", payload: { folderId: FOLDER, validFor: "7d" } });
    await actor.settled();
    actor.send({ type: "chooseLinkTime", payload: { folderId: FOLDER, validFor: "7d" } });
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE, isExtra: true } });
    await actor.settled();
    expect(saved.map(([, at]) => at)).toEqual([
      VALID_FOR_MS["1d"],
      VALID_FOR_MS["7d"],
      VALID_FOR_MS["7d"] + 1000,
    ]);
  });

  test("while a link is shown, createLink for an extra link with no album or a turned-off code, and endLink with no album, do nothing", async () => {
    const OTHER = "e".repeat(64);
    const saved: [string, number][] = [];
    const ended: [string, number][] = [];
    const { actor } = setup({
      saveLinkTime: async (folderId, at) => {
        saved.push([folderId, at]);
        return [null, { ok: true }];
      },
      turnOff: async () => [null, { invite: { code: NEW_CODE } }],
      endLink: async (folderId, endsAt) => {
        ended.push([folderId, endsAt]);
        return [null, { ok: true }];
      },
    });
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    await actor.settled();
    turnOff(actor, OTHER, NEW_CODE);
    await actor.settled();
    expect(actor.state.name).toBe("linkMade");
    actor.send({ type: "createLink", payload: { folderId: OTHER, code: NEW_CODE, isExtra: true } });
    await actor.settled();
    actor.send({ type: "createLink", payload: { folderId: "", code: CODE, isExtra: true } });
    await actor.settled();
    actor.send({ type: "endLink", payload: { folderId: "", endsAt: 5000 } });
    await actor.settled();
    expect(saved).toHaveLength(1);
    expect(ended).toEqual([]);
    expect(actor.state.name).toBe("linkMade");
  });
});
