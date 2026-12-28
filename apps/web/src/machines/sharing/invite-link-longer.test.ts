import { VirtualClock } from "@mantaq/core";
import { recordRuns } from "@mantaq/inspect/record";
import { onOutput } from "@mantaq/sugar";
import { describe, expect, test } from "vite-plus/test";
import {
  inviteLinkMachine,
  linkTimeFor,
  VALID_FOR_MS,
  type InviteLinkPort,
  type ValidFor,
} from "./invite-link-machine";

const FOLDER = "f".repeat(64);
const OTHER = "e".repeat(64);
const CODE = "c".repeat(64);
const NEW_CODE = "d".repeat(64);

type Actor = ReturnType<typeof inviteLinkMachine.create>;

const okPort = (saved: [string, number][] = []): InviteLinkPort => ({
  turnOff: async () => [null, { invite: { code: NEW_CODE } }],
  endLink: async () => [null, { ok: true }],
  saveLinkTime: async (folderId, at) => {
    saved.push([folderId, at]);
    return [null, { ok: true }];
  },
});

function setup(port: InviteLinkPort = okPort()) {
  const clock = VirtualClock();
  const actor = make.create({ clock, port });
  return { clock, actor };
}

const make = recordRuns(inviteLinkMachine);

const context = (actor: Actor) =>
  actor.snapshot().context as {
    folderId: string;
    validFor: ValidFor;
    pickedFor?: string;
    offCode: string;
    gone?: { folderId: string; why: "turnedOff" | "ranOut"; endsAt?: number };
    sentBefore?: { folderId: string; endsAt: number };
  };
const expiresAt = (actor: Actor) => (actor.snapshot().payload as { expiresAt: number }).expiresAt;
const outputs = (actor: Actor) => {
  const seen: string[] = [];
  onOutput(actor, (e) => seen.push(e.type));
  return seen;
};

/** Makes a link for FOLDER with the given time (default 1 day) and waits until it is saved. */
async function makeLink(actor: Actor, validFor?: ValidFor) {
  if (validFor) actor.send({ type: "chooseLinkTime", payload: { folderId: FOLDER, validFor } });
  actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
  await actor.settled();
}

describe("invite link: gone", () => {
  test("ending one link sets gone to turnedOff with that link's end", async () => {
    const { actor } = setup();
    await makeLink(actor);
    const endsAt = expiresAt(actor);
    actor.send({ type: "endLink", payload: { folderId: FOLDER, endsAt } });
    await actor.settled();
    expect(actor.state.name).toBe("noLinkYet");
    expect(context(actor).gone).toEqual({ folderId: FOLDER, why: "turnedOff", endsAt });
  });

  test("turning off all links sets gone to turnedOff without an end", async () => {
    const { actor } = setup();
    await makeLink(actor);
    actor.send({ type: "turnOffLink", payload: { folderId: FOLDER, code: CODE } });
    await actor.settled();
    const gone = context(actor).gone;
    expect(gone).toEqual({ folderId: FOLDER, why: "turnedOff" });
    expect(gone && "endsAt" in gone).toBe(false);
  });

  test("a link running out sets gone to ranOut with that link's end", async () => {
    const { clock, actor } = setup();
    await makeLink(actor, "1h");
    const endsAt = expiresAt(actor);
    clock.advance(VALID_FOR_MS["1h"]);
    await actor.settled();
    expect(actor.state.name).toBe("noLinkYet");
    expect(context(actor).gone).toEqual({ folderId: FOLDER, why: "ranOut", endsAt });
  });

  test("a new link for the album clears gone; a link for another album keeps it", async () => {
    const { actor } = setup();
    await makeLink(actor, "1h");
    const endsAt = expiresAt(actor);
    actor.send({ type: "endLink", payload: { folderId: FOLDER, endsAt } });
    await actor.settled();
    actor.send({ type: "createLink", payload: { folderId: OTHER, code: CODE } });
    await actor.settled();
    expect(context(actor).gone).toEqual({ folderId: FOLDER, why: "turnedOff", endsAt });
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    await actor.settled();
    expect(context(actor).gone).toBeUndefined();
  });
});

describe("invite link: makeLongerLink", () => {
  test("saves a link of the picked time and sets sentBefore to the link people have", async () => {
    const saved: [string, number][] = [];
    const { actor } = setup(okPort(saved));
    await makeLink(actor, "1h");
    const sentBefore = expiresAt(actor);
    actor.send({
      type: "makeLongerLink",
      payload: { folderId: FOLDER, code: CODE, validFor: "7d", sentBefore },
    });
    await actor.settled();
    expect(actor.state.name).toBe("linkMade");
    expect(expiresAt(actor)).toBe(VALID_FOR_MS["7d"]);
    expect(saved).toEqual([
      [FOLDER, VALID_FOR_MS["1h"]],
      [FOLDER, VALID_FOR_MS["7d"]],
    ]);
    expect(context(actor).sentBefore).toEqual({ folderId: FOLDER, endsAt: sentBefore });
  });

  test("made longer twice before sending keeps the first sentBefore", async () => {
    const { actor } = setup();
    await makeLink(actor, "1h");
    const first = expiresAt(actor);
    actor.send({
      type: "makeLongerLink",
      payload: { folderId: FOLDER, code: CODE, validFor: "1d", sentBefore: first },
    });
    await actor.settled();
    const second = expiresAt(actor);
    actor.send({
      type: "makeLongerLink",
      payload: { folderId: FOLDER, code: CODE, validFor: "7d", sentBefore: second },
    });
    await actor.settled();
    expect(context(actor).sentBefore).toEqual({ folderId: FOLDER, endsAt: first });
  });

  test("the sentBefore is replaced when the first one has run out", async () => {
    const { clock, actor } = setup();
    await makeLink(actor, "1h");
    const first = expiresAt(actor);
    actor.send({
      type: "makeLongerLink",
      payload: { folderId: FOLDER, code: CODE, validFor: "1d", sentBefore: first },
    });
    await actor.settled();
    clock.advance(VALID_FOR_MS["1h"]);
    await actor.settled();
    const second = expiresAt(actor);
    actor.send({
      type: "makeLongerLink",
      payload: { folderId: FOLDER, code: CODE, validFor: "7d", sentBefore: second },
    });
    await actor.settled();
    expect(context(actor).sentBefore).toEqual({ folderId: FOLDER, endsAt: second });
  });

  test("linkHandedOut clears sentBefore for its own album only", async () => {
    const { actor } = setup();
    await makeLink(actor, "1h");
    actor.send({
      type: "makeLongerLink",
      payload: { folderId: FOLDER, code: CODE, validFor: "7d", sentBefore: expiresAt(actor) },
    });
    await actor.settled();
    const kept = context(actor).sentBefore;
    actor.send({ type: "linkHandedOut", payload: { folderId: OTHER, endsAt: expiresAt(actor) } });
    await actor.settled();
    expect(context(actor).sentBefore).toEqual(kept);
    actor.send({ type: "linkHandedOut", payload: { folderId: FOLDER, endsAt: expiresAt(actor) } });
    await actor.settled();
    expect(context(actor).sentBefore).toBeUndefined();
  });

  test("ending the earlier link clears sentBefore; turning off all links clears it too", async () => {
    const { actor } = setup();
    await makeLink(actor, "1h");
    const earlier = expiresAt(actor);
    actor.send({
      type: "makeLongerLink",
      payload: { folderId: FOLDER, code: CODE, validFor: "7d", sentBefore: earlier },
    });
    await actor.settled();
    actor.send({ type: "endLink", payload: { folderId: FOLDER, endsAt: earlier } });
    await actor.settled();
    expect(context(actor).sentBefore).toBeUndefined();

    await makeLink(actor, "7d");
    actor.send({
      type: "makeLongerLink",
      payload: { folderId: FOLDER, code: CODE, validFor: "1d", sentBefore: expiresAt(actor) },
    });
    await actor.settled();
    expect(context(actor).sentBefore).toBeDefined();
    actor.send({ type: "turnOffLink", payload: { folderId: FOLDER, code: CODE } });
    await actor.settled();
    expect(context(actor).sentBefore).toBeUndefined();
  });

  test.each([
    ["an empty album", { folderId: "", code: CODE, validFor: "7d", off: false }],
    ["the code just turned off", { folderId: FOLDER, code: CODE, validFor: "7d", off: true }],
    ["an unknown time", { folderId: FOLDER, code: CODE, validFor: "2y", off: false }],
  ])("does nothing for %s", async (_name, picked) => {
    const { actor } = setup();
    if (picked.off) {
      await makeLink(actor, "1h");
      actor.send({ type: "turnOffLink", payload: { folderId: FOLDER, code: CODE } });
      await actor.settled();
    }
    const before = actor.state.name;
    actor.send({
      type: "makeLongerLink",
      payload: {
        folderId: picked.folderId,
        code: picked.code,
        validFor: picked.validFor as ValidFor,
        sentBefore: 1,
      },
    });
    await actor.settled();
    expect(actor.state.name).toBe(before);
    expect(context(actor).sentBefore).toBeUndefined();
  });

  test("a failed save keeps sentBefore and emits linkNotSaved", async () => {
    let fail = false;
    const port: InviteLinkPort = {
      ...okPort(),
      saveLinkTime: async () => (fail ? [new Error("no"), null] : [null, { ok: true }]),
    };
    const { actor } = setup(port);
    const seen = outputs(actor);
    await makeLink(actor, "1h");
    const earlier = expiresAt(actor);
    fail = true;
    actor.send({
      type: "makeLongerLink",
      payload: { folderId: FOLDER, code: CODE, validFor: "7d", sentBefore: earlier },
    });
    await actor.settled();
    expect(context(actor).sentBefore).toEqual({ folderId: FOLDER, endsAt: earlier });
    expect(seen).toContain("linkNotSaved");
  });

  test("validFor is 1d again after a save", async () => {
    const { actor } = setup();
    await makeLink(actor, "7d");
    expect(context(actor).validFor).toBe("1d");
    actor.send({
      type: "makeLongerLink",
      payload: { folderId: FOLDER, code: CODE, validFor: "1h", sentBefore: expiresAt(actor) },
    });
    await actor.settled();
    expect(context(actor).validFor).toBe("1d");
  });
});

describe("invite link: two albums", () => {
  test("a time picked for one album is not used for another", async () => {
    const saved: [string, number][] = [];
    const { actor } = setup(okPort(saved));
    actor.send({ type: "chooseLinkTime", payload: { folderId: OTHER, validFor: "7d" } });
    await makeLink(actor);
    expect(saved).toEqual([[FOLDER, VALID_FOR_MS["1d"]]]);
  });

  test("a time picked for another album while a link saves leaves that link as it is", async () => {
    const saved: [string, number][] = [];
    const { actor } = setup(okPort(saved));
    actor.send({ type: "chooseLinkTime", payload: { folderId: FOLDER, validFor: "1h" } });
    actor.send({ type: "createLink", payload: { folderId: FOLDER, code: CODE } });
    actor.send({ type: "chooseLinkTime", payload: { folderId: OTHER, validFor: "7d" } });
    await actor.settled();
    expect(saved).toEqual([[FOLDER, VALID_FOR_MS["1h"]]]);
    expect(linkTimeFor(context(actor), { folderId: OTHER })).toBe("7d");
    expect(linkTimeFor(context(actor), { folderId: FOLDER })).toBe("1d");
  });

  test("sending the shorter link once more, while the longer one saves, keeps sentBefore", async () => {
    const { actor } = setup();
    await makeLink(actor, "1h");
    const sent = expiresAt(actor);
    actor.send({
      type: "makeLongerLink",
      payload: { folderId: FOLDER, code: CODE, validFor: "7d", sentBefore: sent },
    });
    actor.send({ type: "linkHandedOut", payload: { folderId: FOLDER, endsAt: sent } });
    await actor.settled();
    expect(context(actor).sentBefore).toEqual({ folderId: FOLDER, endsAt: sent });
  });
});

test("Nils makes his link valid for longer and sends it again", async () => {
  const { actor } = setup();
  await makeLink(actor, "1h");
  const sent = expiresAt(actor);
  actor.send({
    type: "makeLongerLink",
    payload: { folderId: FOLDER, code: CODE, validFor: "7d", sentBefore: sent },
  });
  await actor.settled();
  expect(actor.state.name).toBe("linkMade");
  expect(expiresAt(actor)).toBe(VALID_FOR_MS["7d"]);
  expect(context(actor).sentBefore).toEqual({ folderId: FOLDER, endsAt: sent });
  actor.send({ type: "linkHandedOut", payload: { folderId: FOLDER, endsAt: expiresAt(actor) } });
  await actor.settled();
  expect(context(actor).sentBefore).toBeUndefined();
  expect(actor.state.name).toBe("linkMade");
});

test("Nils's link runs out, and he sends a new one", async () => {
  const { clock, actor } = setup();
  await makeLink(actor, "1h");
  clock.advance(VALID_FOR_MS["1h"]);
  await actor.settled();
  expect(actor.state.name).toBe("noLinkYet");
  expect(context(actor).gone?.why).toBe("ranOut");
  await makeLink(actor);
  expect(actor.state.name).toBe("linkMade");
  expect(context(actor).gone).toBeUndefined();
});
