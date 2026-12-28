import { onOutput } from "@mantaq/sugar";
import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import { addFriendMachine, openPicker, pickRole, toggleFriend } from "./add-friend-machine";

const KARI = "6b".repeat(32);
const OLE = "6f".repeat(32);
const FOLDER = "f1".repeat(32);

const make = recordRuns(addFriendMachine);

test("Nils adds Kari to Lisbon trip as a Viewer, and she joins from her albums list", async () => {
  const actor = make.create({ port: { offerAlbum: async () => [null, { ok: true }] } });
  const outputs: { type: string; payload?: unknown }[] = [];
  onOutput(actor, (e) =>
    outputs.push({ type: e.type, payload: (e as { payload?: unknown }).payload }),
  );
  const send = async (type: string, payload?: unknown) => {
    actor.send({ type, payload } as never);
    await actor.settled();
  };

  await send("openPicker", {
    folderId: FOLDER,
    albumName: "Lisbon trip",
    friends: [
      { identity: KARI, name: "Kari" },
      { identity: OLE, name: "Ole" },
    ],
    memberIdentities: [],
  });
  await send("toggleFriend", { identity: KARI });
  await send("pickRole", { role: "reader" });

  expect(actor.state.name).toBe("showingPeopleWithAddFriend");
  expect(outputs).toEqual([{ type: "friendsAsked", payload: { names: ["Kari"], role: "reader" } }]);
});

const ben = { identity: "62".repeat(32), name: "Ben" };
const summerHouse = {
  folderId: FOLDER,
  albumName: "Summer house",
  friends: [ben],
  memberIdentities: [],
};

test("Ben accepts Anders's friend link, and Anders adds Ben to Summer house", async () => {
  const actor = make.create({});
  actor.send(openPicker.create(summerHouse));
  actor.send(toggleFriend.create({ identity: ben.identity }));
  actor.send(pickRole.create({ role: "member" }));
  await actor.settled();
  expect(actor.state.name).toBe("showingPeopleWithAddFriend");
});

test("Ben's phone is off when Anders adds Ben to Summer house, and the invite waits", async () => {
  const actor = make.create({});
  actor.send(openPicker.create(summerHouse));
  actor.send(toggleFriend.create({ identity: ben.identity }));
  actor.send(pickRole.create({ role: "member" }));
  const answers = [{ ...ben, outcome: "waiting" }];
  actor.inject({ type: "friendsAnswered", payload: { answers } });
  await actor.settled();
  expect(actor.snapshot().payload).toEqual({
    folderId: FOLDER,
    albumName: "Summer house",
    role: "member",
    answers,
  });
});
