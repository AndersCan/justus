import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import {
  albumPhotosLeft,
  computerAlbumMachine,
  personIsInAlbum,
  removeHeard,
  shutOutHeardForAlbum,
} from "./computer-album-machine";
import { watchWalk } from "../walk-end";

const make = recordRuns(computerAlbumMachine);

test("Anders joins Maya's album, and Home Mac saves it without Maya doing anything", () => {
  const actor = make.create({});
  const end = watchWalk(actor);
  actor.send(personIsInAlbum.create());
  actor.send(albumPhotosLeft.create({ photosLeft: 42 }));
  actor.send(albumPhotosLeft.create({ photosLeft: 0 }));
  expect(end()).toEqual({ state: "albumSaved", payload: undefined, told: [] });
});

test("Maya removes Anders, and both his phone and Home Mac lose the album", () => {
  const actor = make.create({});
  const end = watchWalk(actor);
  actor.send(personIsInAlbum.create());
  actor.send(albumPhotosLeft.create({ photosLeft: 0 }));
  actor.send(removeHeard.create());
  expect(end()).toEqual({
    state: "albumGoneAfterRemove",
    payload: undefined,
    told: ["deleteAlbumHere"],
  });
});

test("Home Mac is stolen, and Anders shuts it out from his phone", () => {
  const actor = make.create({});
  const end = watchWalk(actor);
  actor.send(personIsInAlbum.create());
  actor.send(albumPhotosLeft.create({ photosLeft: 0 }));
  actor.send(shutOutHeardForAlbum.create());
  expect(end()).toEqual({
    state: "albumGoneAfterShutOut",
    payload: undefined,
    told: ["deleteAlbumHere"],
  });
});

test("Home Mac was shut out before Anders joins Maya's album, and never gets it", () => {
  const actor = make.create({});
  const end = watchWalk(actor);
  actor.send(shutOutHeardForAlbum.create());
  actor.send(personIsInAlbum.create());
  expect(end()).toEqual({ state: "albumGoneAfterShutOut", payload: undefined, told: [] });
});
