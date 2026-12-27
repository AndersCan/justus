import type { AlbumHelper, FolderSummary } from "@justus/core";
import { describe, expect, test } from "vite-plus/test";
import { computerChoice, isKnownIn } from "./computer-choice";

const HOME = "a".repeat(64);
const WORK = "b".repeat(64);

function albumWith(helper?: Partial<AlbumHelper>): FolderSummary {
  const album = { id: "f1", name: "Trip", role: "creator" } as FolderSummary;
  if (!helper) return album;
  return {
    ...album,
    helper: { identity: HOME, state: "ready", answersOnTheWay: 0, connected: true, ...helper },
  };
}

describe("the choice of a computer", () => {
  test("is off when no album has one", () => {
    expect(computerChoice({ identity: HOME, albums: [albumWith()] })).toEqual({ state: "off" });
  });

  test("waits while one shared album waits, and is ready when all are", () => {
    const ready = albumWith();
    const waiting = albumWith({ state: "waiting" });
    expect(computerChoice({ identity: HOME, albums: [albumWith({}), waiting] }).state).toBe(
      "waiting",
    );
    expect(computerChoice({ identity: HOME, albums: [albumWith({}), ready] }).state).toBe("ready");
  });

  test("is off for one person and names the other while the other is chosen", () => {
    const albums = [albumWith({ name: undefined }), albumWith({ name: "Home" })];
    const choice = computerChoice({ identity: WORK, albums });
    expect(choice.state).toBe("off");
    expect(choice.other?.name).toBe("Home");
  });

  test("shows the choice being saved, whatever the albums still say", () => {
    const albums = [albumWith({})];
    const toWork = { identity: WORK };
    expect(computerChoice({ identity: WORK, albums, saving: toWork })).toEqual({
      state: "waiting",
    });
    expect(computerChoice({ identity: HOME, albums, saving: toWork })).toEqual({ state: "off" });
    expect(computerChoice({ identity: HOME, albums, saving: { identity: null } })).toEqual({
      state: "off",
    });
  });

  test("compares identities in lower case", () => {
    const albums = [albumWith({ identity: HOME.toUpperCase() })];
    expect(computerChoice({ identity: HOME, albums }).state).toBe("ready");
  });
});

test("a person is known once the album lists their identity", () => {
  expect(isKnownIn({}, { identity: HOME })).toBe(false);
  const identities = [{ key: "k1", identity: HOME }];
  expect(isKnownIn({ identities }, { identity: HOME })).toBe(true);
  expect(isKnownIn({ identities }, { identity: WORK })).toBe(false);
});
