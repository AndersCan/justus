import { VirtualClock } from "@mantaq/core";
import { recordRuns } from "@mantaq/inspect/record";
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
  };
const expiresAt = (actor: Actor) => (actor.snapshot().payload as { expiresAt: number }).expiresAt;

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
});

test("Nils turns off his 1 hour link, picks 7 days, and sends a new one", async () => {
  const { actor } = setup();
  await makeLink(actor, "1h");
  actor.send({ type: "endLink", payload: { folderId: FOLDER, endsAt: expiresAt(actor) } });
  await actor.settled();
  expect(actor.state.name).toBe("noLinkYet");
  expect(context(actor).gone?.why).toBe("turnedOff");
  await makeLink(actor, "7d");
  expect(actor.state.name).toBe("linkMade");
  expect(expiresAt(actor)).toBe(VALID_FOR_MS["7d"]);
  expect(context(actor).gone).toBeUndefined();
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
