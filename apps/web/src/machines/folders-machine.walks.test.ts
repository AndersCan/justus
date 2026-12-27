import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import { foldersMachine } from "./folders-machine";

const make = recordRuns(foldersMachine);

test("Anna creates the album Trip and sees it in her albums", async () => {
  const actor = make.create();
  actor.send({ type: "REFRESH" });
  actor.inject({
    type: "ALBUMS_LOADED",
    payload: { folders: [], asks: [], offers: [], activeId: null },
  });
  await actor.settled();
  actor.send({ type: "CREATE_FOLDER", payload: { name: "Trip" } });
  actor.inject({
    type: "CREATED",
    payload: { folder: { id: "trip", name: "Trip" } as never },
  });
  await actor.settled();
  expect(actor.state.name).toBe("showingAlbums");
});

const listed = {
  type: "ALBUMS_LOADED",
  payload: { folders: [], asks: [], offers: [], activeId: null },
} as const;

const ask = { type: "ASK_TO_ADD_PHOTOS", payload: { folderId: "summer", name: "Summer" } } as const;

test("A Viewer asks to add photos and videos", async () => {
  const actor = make.create();
  actor.send({ type: "REFRESH" });
  actor.inject(listed);
  await actor.settled();
  actor.send(ask);
  actor.inject(listed);
  await actor.settled();
  expect(actor.state.name).toBe("showingAlbums");
});

test("Asking to add photos fails and the button comes back", async () => {
  const actor = make.create();
  actor.send({ type: "REFRESH" });
  actor.inject(listed);
  await actor.settled();
  actor.send(ask);
  actor.inject({ type: "ALBUM_CHANGE_FAILED", payload: { message: "no" } });
  await actor.settled();
  expect(actor.state.name).toBe("couldNotChangeAlbum");
});

const home = { type: "CHOOSE_COMPUTER", payload: { identity: "home", name: "Home" } } as const;

test("Anna picks her computer to take requests while her phone is off", async () => {
  const actor = make.create();
  actor.send({ type: "REFRESH" });
  actor.inject(listed);
  await actor.settled();
  actor.send(home);
  actor.inject(listed);
  await actor.settled();
  expect(actor.state.name).toBe("showingAlbums");
});

test("Anna's choice of a computer is not saved and the switch goes back", async () => {
  const actor = make.create();
  actor.send({ type: "REFRESH" });
  actor.inject(listed);
  await actor.settled();
  actor.send(home);
  actor.inject({ type: "ALBUM_CHANGE_FAILED", payload: { message: "disk full" } });
  await actor.settled();
  expect(actor.state.name).toBe("couldNotChangeAlbum");
});

const keepForBo = {
  type: "SET_MAY_TAKE_OUT",
  payload: { folderId: "trip", identity: "bo", name: "Bo", allowed: false },
} as const;

test("Anna keeps photos in Justus for Bo", async () => {
  const actor = make.create();
  actor.send({ type: "REFRESH" });
  actor.inject(listed);
  await actor.settled();
  actor.send(keepForBo);
  actor.inject(listed);
  await actor.settled();
  expect(actor.state.name).toBe("showingAlbums");
});

test("Anna's setting for Bo is not saved and the switch goes back", async () => {
  const actor = make.create();
  actor.send({ type: "REFRESH" });
  actor.inject(listed);
  await actor.settled();
  actor.send(keepForBo);
  actor.inject({ type: "ALBUM_CHANGE_FAILED", payload: { message: "disk full" } });
  await actor.settled();
  expect(actor.state.name).toBe("couldNotChangeAlbum");
});
