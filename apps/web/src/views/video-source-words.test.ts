// @vitest-environment happy-dom
import type { HolderMember, Photo } from "@justus/core";
import { render, type TemplateResult } from "lit-html";
import { expect, test } from "vite-plus/test";

import type { AlbumOnComputer } from "../machines/own-computer/album-on-computer";
import { slowWords, waitingWords } from "./video-source-words";

interface ComputerFixture {
  name: string;
  isOnline: boolean;
  kind: AlbumOnComputer["kind"];
  photosLeft?: number;
}

interface HoldersFixture {
  others?: HolderMember[];
  quiet?: HolderMember[];
}

interface MemberFixture {
  name: string;
  connected: boolean;
}

function albumOnComputer(options: ComputerFixture): AlbumOnComputer {
  return {
    computer: { identity: options.name, name: options.name, isOnline: options.isOnline },
    kind: options.kind,
    photosLeft: options.photosLeft ?? 0,
    notKept: 0,
  };
}

function holdersOf(options: HoldersFixture): Pick<Photo, "holders"> {
  return {
    holders: {
      kind: "inAlbum",
      here: false,
      previewHere: false,
      others: options.others ?? [],
      quiet: (options.quiet ?? []).map((person) => ({
        ...person,
        connected: false,
        lastSeenAt: 0,
      })),
      unsure: [],
      waiting: [],
      previews: [],
      former: [],
      left: [],
    },
  };
}

function member(options: MemberFixture): HolderMember {
  return { key: options.name, name: options.name, connected: options.connected };
}

function textOf(result: TemplateResult): string {
  const host = document.createElement("div");
  render(result, host);
  return host.textContent ?? "";
}

const NOBODY_SLOW = "This video is slow to load. Justus keeps trying.";

test("slowWords says slow when a connected phone has the video", () => {
  const photo = holdersOf({ others: [member({ name: "Ben", connected: true })] });
  const onComputers = [albumOnComputer({ name: "Ada's laptop", isOnline: false, kind: "left" })];
  expect(textOf(slowWords(photo, { onComputers }))).toBe(NOBODY_SLOW);
});

test("slowWords says slow when no computer is online", () => {
  const onComputers = [albumOnComputer({ name: "Ada's laptop", isOnline: false, kind: "left" })];
  expect(textOf(slowWords(holdersOf({}), { onComputers }))).toBe(NOBODY_SLOW);
});

test("slowWords says slow when an online computer has the whole album", () => {
  const onComputers = [albumOnComputer({ name: "Ada's laptop", isOnline: true, kind: "has" })];
  expect(textOf(slowWords(holdersOf({}), { onComputers }))).toBe(NOBODY_SLOW);
});

test("slowWords names an online computer that still has photos left to save", () => {
  const onComputers = [
    albumOnComputer({ name: "Ada's laptop", isOnline: true, kind: "left", photosLeft: 3 }),
  ];
  expect(textOf(slowWords(holdersOf({}), { onComputers }))).toBe(
    "This video hasn't loaded yet. 3 photos left to save to Ada's laptop.",
  );
});

test("slowWords claims nothing for an online computer that had the album", () => {
  const onComputers = [albumOnComputer({ name: "Ada's laptop", isOnline: true, kind: "had" })];
  expect(textOf(slowWords(holdersOf({}), { onComputers }))).toBe("This video hasn't loaded yet.");
});

test("slowWords claims nothing for an online computer that has not said what it has", () => {
  const onComputers = [albumOnComputer({ name: "Ada's laptop", isOnline: true, kind: "unread" })];
  expect(textOf(slowWords(holdersOf({}), { onComputers }))).toBe("This video hasn't loaded yet.");
});

test("slowWords says slow of a video this phone has, whatever the computer lacks", () => {
  const photo = { ...holdersOf({}), mine: true };
  const onComputers = [
    albumOnComputer({ name: "Ada's laptop", isOnline: true, kind: "left", photosLeft: 3 }),
  ];
  expect(textOf(slowWords(photo, { onComputers }))).toBe(NOBODY_SLOW);
});

test("slowWords names the first online computer, furthest first", () => {
  const onComputers = [
    albumOnComputer({ name: "Far laptop", isOnline: true, kind: "had" }),
    albumOnComputer({ name: "Near laptop", isOnline: true, kind: "left", photosLeft: 1 }),
  ];
  expect(textOf(slowWords(holdersOf({}), { onComputers }))).toBe("This video hasn't loaded yet.");
});

test("slowWords gives the same words for a connected computer that is off as for none", () => {
  const photo = holdersOf({});
  const off = [albumOnComputer({ name: "Ada's laptop", isOnline: true, kind: "off" })];
  expect(textOf(slowWords(photo, { onComputers: off }))).toBe(NOBODY_SLOW);
  expect(textOf(slowWords(photo, { onComputers: [] }))).toBe(NOBODY_SLOW);
});

test("slowWords takes the words of the connected computer that has the album, not one that is off", () => {
  const photo = holdersOf({});
  const onComputers = [
    albumOnComputer({ name: "Ada's laptop", isOnline: true, kind: "off" }),
    albumOnComputer({ name: "Ben's laptop", isOnline: true, kind: "has" }),
  ];
  const has = [albumOnComputer({ name: "Ben's laptop", isOnline: true, kind: "has" })];
  expect(textOf(slowWords(photo, { onComputers }))).toBe(NOBODY_SLOW);
  expect(textOf(slowWords(photo, { onComputers }))).toBe(
    textOf(slowWords(photo, { onComputers: has })),
  );
});

test("waitingWords falls back to the slow words while an online computer waits on phones", () => {
  const onComputers = [
    albumOnComputer({ name: "Ada's laptop", isOnline: true, kind: "left", photosLeft: 2 }),
  ];
  expect(textOf(waitingWords(holdersOf({}), { onComputers }))).toBe(
    "This video hasn't loaded yet. 2 photos left to save to Ada's laptop.",
  );
});

test("waitingWords counts an offline computer that had the album", () => {
  const onComputers = [albumOnComputer({ name: "Ada's laptop", isOnline: false, kind: "had" })];
  expect(textOf(waitingWords(holdersOf({}), { onComputers }))).toBe(
    "Waiting for a phone or computer that has this video. It plays when one connects.",
  );
});

test("waitingWords names the one other person holding the video, in the possessive", () => {
  const photo = holdersOf({ others: [member({ name: "Ben", connected: false })] });
  expect(textOf(waitingWords(photo, { onComputers: [] }))).toBe(
    "Ben's phone isn't connected. The video plays when it is.",
  );
});

test("waitingWords counts a quiet holder as the one other person", () => {
  const photo = holdersOf({ quiet: [member({ name: "Ben", connected: false })] });
  expect(textOf(waitingWords(photo, { onComputers: [] }))).toBe(
    "Ben's phone isn't connected. The video plays when it is.",
  );
});

test("waitingWords falls back to the generic words when several people hold the video", () => {
  const photo = holdersOf({
    others: [member({ name: "Ben", connected: false }), member({ name: "Cy", connected: false })],
  });
  expect(textOf(waitingWords(photo, { onComputers: [] }))).toBe(
    "Waiting for a phone that has this video. It plays when one connects.",
  );
});
