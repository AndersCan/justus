import { VirtualClock } from "@mantaq/core";
import { onOutput } from "@mantaq/sugar";
import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import { askAnswered, friendOfferMachine, join, JOIN_WAIT_MS } from "./friend-offer-machine";

const NILS = "4e".repeat(32);
const FOLDER = "f1".repeat(32);
const CODE = "c0".repeat(32);

const make = recordRuns(friendOfferMachine);

test("Nils adds Kari to Lisbon trip as a Viewer, and she joins from her albums list", async () => {
  const actor = make.create({
    clock: VirtualClock(),
    port: { joinOffer: async () => [null, { ok: true }] },
  });
  const outputs: { type: string; payload?: unknown }[] = [];
  onOutput(actor, (e) =>
    outputs.push({ type: e.type, payload: (e as { payload?: unknown }).payload }),
  );
  const send = async (type: string, payload?: unknown) => {
    actor.send({ type, payload } as never);
    await actor.settled();
  };

  await send("join", {
    offer: { code: CODE, owner: NILS, albumName: "Lisbon trip", ownerName: "Nils" },
  });
  await send("askAnswered", { code: CODE, answer: "accepted", folderId: FOLDER });

  expect(actor.state.name).toBe("showingFriendOffers");
  expect(outputs).toEqual([{ type: "openAlbum", payload: { folderId: FOLDER } }]);
});

const summerHouse = {
  code: "a5".repeat(32),
  owner: "61".repeat(32),
  albumName: "Summer house",
  ownerName: "Anders",
};

async function joinSummerHouse() {
  const actor = make.create({ clock: VirtualClock() });
  const told: unknown[] = [];
  onOutput(actor, (output) => told.push(output));
  actor.send(join.create({ offer: summerHouse }));
  actor.send(askAnswered.create({ code: summerHouse.code, answer: "accepted", folderId: FOLDER }));
  await actor.settled();
  return told;
}

const opened = [{ type: "openAlbum", payload: { folderId: FOLDER } }];

test("Ben accepts Anders's friend link, and Anders adds Ben to Summer house", async () => {
  expect(await joinSummerHouse()).toMatchObject(opened);
});

test("Ben's phone is off when Anders adds Ben to Summer house, and his join gives up after the wait", async () => {
  const clock = VirtualClock();
  const actor = make.create({ clock });
  const told: unknown[] = [];
  onOutput(actor, (output) => told.push(output));
  actor.send(join.create({ offer: summerHouse }));
  await actor.settled();
  clock.advance(JOIN_WAIT_MS);
  await actor.settled();
  expect(actor.state.name).toBe("showingFriendOffers");
  expect(told).toMatchObject([
    { type: "couldNotJoin", payload: { albumName: "Summer house", ownerName: "Anders" } },
  ]);
});
