import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import { albumFromAlbumMachine, type AlbumFromAlbumPort } from "./album-from-album-machine";

const make = recordRuns(albumFromAlbumMachine);

const hytta = {
  name: "Hytta",
  people: [
    { identity: "nils", name: "Nils", role: "member" as const },
    { identity: "ben", name: "Ben", role: "reader" as const },
  ],
};

interface PortScene {
  /** People whose phone is off. */
  off?: string[];
  failures?: number;
}

function portFor(scene: PortScene = {}) {
  const asked: string[] = [];
  let failures = scene.failures ?? 0;
  const port: AlbumFromAlbumPort = {
    makeAlbum() {
      if (failures === 0) return Promise.resolve({ albumId: "hytta-2" });
      failures -= 1;
      return Promise.reject(new Error("No space left"));
    },
    invite({ person }) {
      const { identity, name, role } = person;
      asked.push(`${identity} as ${role}`);
      const outcome = scene.off?.includes(identity) ? "waiting" : "asked";
      return Promise.resolve({ identity, name, outcome });
    },
  };
  return { port, asked };
}

function started(port: AlbumFromAlbumPort) {
  const actor = make.create({ port });
  const said: unknown[] = [];
  actor.on("output", { fn: (output) => said.push(output) });
  actor.send({ type: "START_ALBUM_FROM", payload: hytta });
  return { actor, said };
}

const create = {
  type: "CREATE_ALBUM",
  payload: { name: "Hytta 2027", kind: "originals" },
} as const;
const opened = expect.objectContaining({ type: "ALBUM_OPENED", payload: { albumId: "hytta-2" } });

test("Maya starts a new album with everyone from Hytta and they are all asked", async () => {
  const { port, asked } = portFor();
  const { actor, said } = started(port);
  actor.send(create);
  await actor.settled();
  expect(said).toContainEqual(opened);
  expect(asked).toEqual(["nils as member", "ben as reader"]);
  expect(actor.state.name).toBe("notStarting");
});

test("Maya leaves Nils out of the new album", async () => {
  const { port, asked } = portFor();
  const { actor } = started(port);
  actor.send({ type: "TOGGLE_PERSON", payload: { identity: "nils" } });
  actor.send(create);
  await actor.settled();
  expect(asked).toEqual(["ben as reader"]);
});

test("Ben's phone is off, and the new album opens without waiting for him", async () => {
  const { port } = portFor({ off: ["ben"] });
  const { actor, said } = started(port);
  actor.send(create);
  await actor.settled();
  expect(said[0]).toEqual(opened);
  expect(said[1]).toMatchObject({
    payload: { answers: [{ outcome: "asked" }, { name: "Ben", outcome: "waiting" }] },
  });
});

test("The album cannot be made, nobody is asked, and Maya tries again", async () => {
  const { port, asked } = portFor({ failures: 1 });
  const { actor, said } = started(port);
  actor.send(create);
  await actor.settled();
  expect(actor.state.name).toBe("couldNotMakeAlbum");
  expect(asked).toEqual([]);
  actor.send(create);
  await actor.settled();
  expect(said).toContainEqual(opened);
});

test("Maya changes her mind and nothing is made", async () => {
  const { port, asked } = portFor();
  const { actor, said } = started(port);
  actor.send({ type: "CANCEL" });
  await actor.settled();
  expect(actor.state.name).toBe("notStarting");
  expect([...asked, ...said]).toEqual([]);
});
