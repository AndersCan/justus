import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { VirtualClock } from "@mantaq/core";
import { inspectFile } from "@mantaq/inspect";
import { createDriver } from "@mantaq/inspect/drive";
import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import { justusMachine } from "./app";
import { reopenRequest } from "./sharing/join-request-machine";

const here = dirname(fileURLToPath(import.meta.url));

/** Drawn before the app uses them (docs/adr/0005, #1893); the change that wires them in removes this. */
const notWiredYet = [
  join(here, "video", "player-machine.ts"),
  join(here, "photo", "full-photo-machine.ts"),
  join(here, "own-computer", "new-phone-machine.ts"),
  join(here, "own-computer", "person-devices-machine.ts"),
  join(here, "own-computer", "shut-out-computer-machine.ts"),
];

function machineFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "__runs__" ? [] : machineFiles(path);
    return entry.name.endsWith("-machine.ts") ? [path] : [];
  });
}

test("the factory returns every machine the app has, the router as its actor", () => {
  const made = justusMachine.create({ clock: VirtualClock() });
  const wiredFiles = machineFiles(here).filter((file) => !notWiredYet.includes(file));
  const created = wiredFiles.flatMap(
    (file) => readFileSync(file, "utf8").match(/export const \w+Machine = machine\(/g) ?? [],
  );
  expect(Object.keys(made).filter((name) => name !== "actor")).toHaveLength(created.length - 1);
  expect(made.actor.snapshot().context).toHaveProperty("page");
});

test("fuzzing finds exactly the seventeen wires between the app's machines", async () => {
  const loaded = await inspectFile(join(here, "app.ts"));
  const machine = loaded.machines.find((m) => m.id === "justus");
  expect(machine).toBeDefined();
  const wires = new Set(
    machine!.fuzz!.messages.map((m) => `${m.from.split(".")[0]} → ${m.to.split(".")[0]}`),
  );
  // One pair per wire in app.ts; a new wire needs a step in the walk below.
  expect([...wires].toSorted()).toEqual([
    "folders → addVideo",
    "folders → join",
    "folders → presenceClock",
    "folders → sync",
    "gallery → presenceClock",
    "listRefresh → folders",
    "listRefresh → gallery",
    "listRefresh → requests",
    "listRefresh → sync",
    "onboarding → folders",
    "people → requests",
    "photoAdd → addVideo",
    "photoAdd → gallery",
    "sync → folders",
    "sync → presenceClock",
    "sync → reach",
    "sync → requests",
  ]);
  expect(machine?.regions).toHaveLength(39);
}, 60_000);

const recorded = recordRuns(justusMachine);

test("a saved name, an opened album, a sync status, a waiting request, an open sheet and a refresh each reach the machine they are wired to", async () => {
  const made = recorded.create({ clock: VirtualClock() });
  made.onboarding.send({ type: "SKIP" });
  made.onboarding.send({ type: "EDIT_NAME", payload: { name: "Maya" } });
  made.onboarding.send({ type: "SAVE_PROFILE" });
  made.onboarding.inject({ type: "SAVED", payload: { name: "Maya" } });
  await made.onboarding.settled();
  expect(made.folders.snapshot().context.userName).toBe("Maya");

  const ask = {
    code: "c1",
    owner: "o1",
    albumName: "Spain",
    ownerName: "Ann",
    askedAt: 1,
    status: "waiting",
  } as const;
  made.join.send(reopenRequest.create({ ask }));
  made.folders.send({ type: "REFRESH" });
  made.folders.inject({
    type: "ALBUMS_LOADED",
    payload: {
      folders: [{ id: "f1", name: "Spain", role: "member", shareKey: "k1" }],
      asks: [{ ...ask, whoMustUpdate: "you" }],
      offers: [],
      activeId: null,
    },
  } as never);
  expect(made.join.snapshot().path[0]).toBe("waitingForYouToUpdate");

  made.folders.send({ type: "SET_ACTIVE", payload: { folderId: "f1" } });
  made.folders.inject({
    type: "SWITCHED",
    payload: {
      status: {
        name: "Ann",
        folder: { id: "f1" },
        members: [
          { key: "me", name: "Ann", admin: false, connected: true },
          { key: "a", name: "Maya", admin: true, connected: false },
        ],
      },
    },
  } as never);
  await made.folders.settled();
  expect(made.folders.snapshot().context.userName).toBe("Ann");
  made.gallery.send({ type: "LOAD" });
  made.gallery.inject({
    type: "PHOTOS_LOADED",
    payload: {
      photos: [
        {
          id: "p1",
          holders: { kind: "inAlbum", waiting: [{ key: "a", name: "Maya", connected: false }] },
        },
      ],
    },
  } as never);
  made.people.send({ type: "OPEN" } as never);
  made.photoAdd.send({
    type: "ADD_MANY",
    payload: { sources: [{ kind: "path", path: "/p.jpg" }], folderId: "f1", via: "library" },
  } as never);
  expect(made.addVideo.snapshot().context.photosAdding).toBe(true);
  made.photoAdd.inject({
    type: "PHOTO_WENT_IN",
    payload: {
      folderId: "f1",
      item: { id: "p2", folderId: "f1" },
      photo: { id: "p2", folderId: "f1" },
      duplicate: false,
    },
  } as never);
  expect(made.gallery.snapshot().context.photos.map(({ id }) => id)).toEqual(["p2", "p1"]);
  expect(made.addVideo.snapshot().context.photosAdding).toBe(false);
  made.folders.send({ type: "REFRESH" });
  made.folders.inject({
    type: "ALBUMS_LOADED",
    payload: { folders: [], asks: [], offers: [], activeId: null },
  } as never);
  made.listRefresh.send({ type: "REFRESH_ASKED" });
  expect(made.sync.snapshot().path[0]).toBe("checkingAlbum");
  made.listRefresh.inject({ type: "EVERYTHING_LOADED" } as never);
  expect(made.listRefresh.snapshot().path[0]).toBe("resting");
});

test("the whole-app walk names who sent each of its messages, in order", async () => {
  const loaded = await inspectFile(join(here, "app.ts"), { fuzz: false });
  const run = loaded.machines.find((m) => m.id === "justus")?.runs[0];
  expect(run).toBeDefined();
  const driver = createDriver({
    id: "justus",
    create: () => {
      const clock = VirtualClock();
      const made = justusMachine.create({ clock });
      return { actor: made.actor, clock, made };
    },
  });
  const seen: Array<[string | null, string, string | undefined]> = [];
  const dropped: string[] = [];
  driver.reset();
  for (const step of run!.steps) {
    const state = driver.step(step);
    for (const entry of state.after) {
      if (entry?.message === undefined) continue;
      const actor =
        entry.actor !== undefined && "region" in entry.actor ? entry.actor.region : undefined;
      seen.push([entry.message.sender, entry.event, actor]);
      if (entry.message.dropped !== null) dropped.push(entry.event);
    }
  }
  expect(seen).toEqual([
    ["onboarding", "NAME_SEEN", "folders"],
    ["folders", "MEMBERS_CHANGED", "presenceClock"],
    ["folders", "requestChanged", "join"],
    ["folders", "STATUS_SEEN", "sync"],
    ["sync", "NAME_SEEN", "folders"],
    ["sync", "UNREACHABLE", "reach"],
    ["sync", "MEMBERS_CHANGED", "presenceClock"],
    ["sync", "MEMBERS_SEEN", "requests"],
    ["gallery", "MEMBERS_CHANGED", "presenceClock"],
    ["people", "REFRESH", "requests"],
    ["photoAdd", "PHOTOS_STARTED", "addVideo"],
    ["photoAdd", "PHOTO_ADDED", "gallery"],
    ["gallery", "MEMBERS_CHANGED", "presenceClock"],
    ["photoAdd", "PHOTOS_ENDED", "addVideo"],
    ["folders", "MEMBERS_CHANGED", "presenceClock"],
    ["folders", "requestChanged", "join"],
    ["folders", "ADD_RIGHT_LOST", "addVideo"],
  ]);
  expect(dropped).toEqual([]);
}, 60_000);

test("every timed part runs on the clock the app is given", () => {
  const clock = VirtualClock();
  const made = justusMachine.create({ clock });
  const timed = Object.entries(made)
    .filter(([, part]) => part.clock !== undefined)
    .map(([name, part]) => [name, part.clock === clock]);
  expect(Object.fromEntries(timed)).toEqual({
    reach: true,
    presenceClock: true,
    addComputer: true,
    downloadSpeed: true,
    kidMode: true,
    listRefresh: true,
    join: true,
    friendOffer: true,
    inviteLink: true,
  });
});
