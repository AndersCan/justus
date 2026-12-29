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

const summer = { folderId: "summer", name: "Summer" };
const ask = { type: "CHANGE_ALBUM", payload: { kind: "askToAdd", ...summer } } as const;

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

test("Ben is asked again before he leaves with the last copy of two photos", async () => {
  const actor = make.create();
  actor.send({ type: "REFRESH" });
  actor.inject(listed);
  await actor.settled();
  actor.send({ type: "CHANGE_ALBUM", payload: { kind: "leave", ...summer, lastCopies: 0 } });
  actor.inject({ type: "LAST_COPIES_FOUND", payload: { lastCopies: 2 } });
  await actor.settled();
  expect(actor.snapshot().context.lastCopies).toEqual({ lastCopies: 2 });
  actor.send({ type: "CHANGE_ALBUM", payload: { kind: "leave", ...summer, lastCopies: 2 } });
  actor.inject(listed);
  await actor.settled();
  expect(actor.state.name).toBe("showingAlbums");
});

test("Ben is told that his phone could not check for last copies, and leaves anyway", async () => {
  const actor = make.create();
  actor.send({ type: "REFRESH" });
  actor.inject(listed);
  await actor.settled();
  actor.send({ type: "CHANGE_ALBUM", payload: { kind: "leave", ...summer, lastCopies: 0 } });
  actor.inject({ type: "LAST_COPIES_FOUND", payload: { isUnchecked: true } });
  await actor.settled();
  expect(actor.snapshot().context.lastCopies).toEqual({ isUnchecked: true });
  actor.send({ type: "CHANGE_ALBUM", payload: { kind: "leave", ...summer, isUnchecked: true } });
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
  actor.inject({ type: "ALBUM_CHANGE_FAILED", payload: { message: "no", code: "" } });
  await actor.settled();
  expect(actor.state.name).toBe("couldNotChangeAlbum");
});

const home = {
  type: "CHANGE_ALBUM",
  payload: { kind: "computer", identity: "home", name: "Home" },
} as const;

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
  actor.inject({ type: "ALBUM_CHANGE_FAILED", payload: { message: "disk full", code: "" } });
  await actor.settled();
  expect(actor.state.name).toBe("couldNotChangeAlbum");
});
