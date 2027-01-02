import { describe, expect, it } from "vite-plus/test";
import { copy } from "../../copy/copy";
import type { Reach } from "./where-it-broke";
import type { OwnComputer } from "@justus/core";
import { peerName, savesOfComputers, statusWords, troubleWords } from "./peer-words";
import { COMPUTERS_ID } from "../../machines/peers/own-computers";
import en from "../../copy/en.json";

const CONNECTED: Reach = { done: 4, isTrying: false };
const LOOKING: Reach = { done: 1, isTrying: true };
const CONNECTING: Reach = { done: 2, isTrying: true };

describe("statusWords", () => {
  it("reads the faster direction, as received when both are equal", () => {
    const speed = { received: 1_200_000, sent: 300_000 };
    expect(statusWords(CONNECTED, { speed })).toBe("Getting 1.2 MB/s");
    expect(statusWords(CONNECTED, { speed: { received: 300_000, sent: 1_200_000 } })).toBe(
      "Sending 1.2 MB/s",
    );
    expect(statusWords(CONNECTED, { speed: { received: 1_200_000, sent: 1_200_000 } })).toBe(
      "Getting 1.2 MB/s",
    );
  });

  it("reads plain Connected when the speed is too low to show", () => {
    expect(statusWords(CONNECTED, { speed: { received: 399_999, sent: 0 } })).toBe(
      copy("peers.connected"),
    );
  });

  it("reads plain Connected without a speed", () => {
    expect(statusWords(CONNECTED, { speed: undefined })).toBe(copy("peers.connected"));
  });

  it("reads Looking when trying with done below 2 and no trouble", () => {
    expect(statusWords(LOOKING, { speed: undefined })).toBe(copy("peers.looking"));
  });

  it("reads Connecting when trying with done 2 and no trouble", () => {
    expect(statusWords(CONNECTING, { speed: undefined })).toBe(copy("peers.connecting"));
  });

  it("reads Connecting when trying with a trouble", () => {
    const reach: Reach = { done: 1, trouble: "notFound", side: "theirs", isTrying: true };
    expect(statusWords(reach, { speed: undefined })).toBe(copy("peers.connecting"));
  });

  it.each([
    ["offline", copy("peers.offline")],
    ["notFound", copy("peers.not_found")],
    ["noAnswer", copy("peers.no_answer")],
    ["blocked", copy("peers.blocked")],
    ["mustWait", copy("peers.must_wait")],
    ["unclear", copy("peers.unclear")],
  ] as const)("reads the status of trouble %s", (trouble, text) => {
    const reach: Reach = { done: 1, trouble, isTrying: false };
    expect(statusWords(reach, { speed: undefined })).toBe(text);
  });
});

describe("troubleWords", () => {
  it("is undefined without a trouble", () => {
    expect(
      troubleWords(CONNECTED, { name: "Ann", isOwnComputer: false, isOnMobileData: false }),
    ).toBeUndefined();
    expect(
      troubleWords(CONNECTING, { name: "Ann", isOwnComputer: false, isOnMobileData: false }),
    ).toBeUndefined();
  });

  it("reads the offline texts, which name nobody", () => {
    const reach: Reach = { done: 0, trouble: "offline", side: "yours", isTrying: false };
    expect(
      troubleWords(reach, { name: "Ann", isOwnComputer: false, isOnMobileData: false }),
    ).toEqual({
      what: copy("peers.offline_what"),
      help: copy("peers.offline_help"),
    });
  });

  it("reads the not found texts with the name", () => {
    const reach: Reach = { done: 1, trouble: "notFound", side: "theirs", isTrying: false };
    expect(
      troubleWords(reach, { name: "Ann", isOwnComputer: false, isOnMobileData: false }),
    ).toEqual({
      what: copy("peers.not_found_what", { name: "Ann" }),
      help: copy("peers.open_justus_help", { name: "Ann" }),
    });
  });

  it("reads the no answer texts with the name", () => {
    const reach: Reach = { done: 2, trouble: "noAnswer", side: "theirs", isTrying: false };
    expect(
      troubleWords(reach, { name: "Ann", isOwnComputer: false, isOnMobileData: false }),
    ).toEqual({
      what: copy("peers.no_answer_what", { name: "Ann" }),
      help: copy("peers.open_justus_help", { name: "Ann" }),
    });
  });

  it("reads the blocked texts", () => {
    const reach: Reach = { done: 3, trouble: "blocked", side: "between", isTrying: false };
    expect(
      troubleWords(reach, { name: "Ann", isOwnComputer: false, isOnMobileData: false }),
    ).toEqual({
      what: copy("peers.blocked_what", { name: "Ann" }),
      help: copy("peers.blocked_help"),
    });
  });

  it("says to try WiFi for a blocked peer when this phone is on mobile data", () => {
    const reach: Reach = { done: 3, trouble: "blocked", side: "between", isTrying: false };
    expect(
      troubleWords(reach, { name: "Ann", isOwnComputer: false, isOnMobileData: true }),
    ).toEqual({
      what: copy("peers.blocked_what", { name: "Ann" }),
      help: copy("peers.blocked_help_wifi"),
    });
  });

  it("says the approved WiFi help line for a blocked peer on mobile data", () => {
    expect(copy("peers.blocked_help_wifi")).toBe("Try a WiFi network that isn't a phone hotspot.");
    expect(en["peers.blocked_help_wifi"].status).toBe("approved");
  });

  it("keeps the general blocked help when this phone is not known to be on mobile data", () => {
    const reach: Reach = { done: 3, trouble: "blocked", side: "between", isTrying: false };
    expect(
      troubleWords(reach, { name: "Ann", isOwnComputer: false, isOnMobileData: false }),
    ).toEqual({
      what: copy("peers.blocked_what", { name: "Ann" }),
      help: copy("peers.blocked_help"),
    });
  });

  it("keeps the help of the other troubles on mobile data", () => {
    const reach: Reach = { done: 1, trouble: "notFound", side: "theirs", isTrying: false };
    expect(
      troubleWords(reach, { name: "Ann", isOwnComputer: false, isOnMobileData: true }),
    ).toEqual({
      what: copy("peers.not_found_what", { name: "Ann" }),
      help: copy("peers.open_justus_help", { name: "Ann" }),
    });
  });

  it("reads the must wait texts", () => {
    const reach: Reach = { done: 3, trouble: "mustWait", side: "between", isTrying: false };
    expect(
      troubleWords(reach, { name: "Ann", isOwnComputer: false, isOnMobileData: false }),
    ).toEqual({
      what: copy("peers.must_wait_what", { name: "Ann" }),
      help: copy("peers.by_itself_help"),
    });
  });

  it("reads the help of a computer of this person: Justus must be open on it", () => {
    const reach: Reach = { done: 1, trouble: "notFound", side: "theirs", isTrying: false };
    expect(
      troubleWords(reach, { name: "Mac", isOwnComputer: true, isOnMobileData: false }),
    ).toEqual({
      what: copy("peers.not_found_what", { name: "Mac" }),
      help: copy("peers.open_justus_computer_help", { name: "Mac" }),
    });
  });

  it("reads the unclear texts", () => {
    const reach: Reach = { done: 2, trouble: "unclear", isTrying: false };
    expect(
      troubleWords(reach, { name: "Ann", isOwnComputer: false, isOnMobileData: false }),
    ).toEqual({
      what: copy("peers.unclear_what"),
      help: copy("peers.by_itself_help"),
    });
  });
});

describe("peerName", () => {
  const NONE = { friends: {} };
  const SAVED = { friends: { ann: "Saved Ann" } };

  it("names a person by the name saved for them, then their own name", () => {
    const person = { id: "ann", name: "Ann Own" };
    expect(peerName(person, SAVED)).toBe("Saved Ann");
    expect(peerName(person, NONE)).toBe("Ann Own");
  });

  it("reads Someone for a person nothing names", () => {
    expect(peerName({ id: "x", name: "" }, NONE)).toBe(copy("peers.somebody"));
  });

  it("names an own computer by what it calls itself, even when another name is saved for it", () => {
    const computer: Parameters<typeof peerName>[0] = {
      id: "ann",
      name: "Mac",
      isOwnComputer: true,
    };
    expect(peerName(computer, SAVED)).toBe("Mac");
  });

  it("names the group of computers by its title", () => {
    const group: Parameters<typeof peerName>[0] = {
      id: COMPUTERS_ID,
      name: "",
      isOwnComputer: true,
    };
    expect(peerName(group, SAVED)).toBe(copy("home_computers.title"));
  });
});

describe("statusWords of an own computer", () => {
  it("reads what is left to save there, instead of the speed, while connected", () => {
    const speed = { received: 1_200_000, sent: 0 };
    const saves = { photosLeft: 42, albumsLeft: 0 };
    expect(statusWords(CONNECTED, { speed, saves })).toBe(
      copy("own_computers.photos_left_here", { n: 42 }),
    );
  });

  it("reads that it has everything when nothing is left", () => {
    const saves = { photosLeft: 0, albumsLeft: 0 };
    expect(statusWords(CONNECTED, { speed: undefined, saves })).toBe(
      copy("own_computers.has_everything_here"),
    );
  });

  it("reads Connected without what is left, as before", () => {
    expect(statusWords(CONNECTED, { speed: undefined, saves: undefined })).toBe(
      copy("peers.connected"),
    );
  });

  it("reads the trouble, not what is left, while the link is not connected", () => {
    const saves = { photosLeft: 42, albumsLeft: 0 };
    const stuck: Reach = { done: 1, trouble: "notFound", side: "theirs", isTrying: false };
    expect(statusWords(stuck, { speed: undefined, saves })).toBe(copy("peers.not_found"));
  });
});

describe("savesOfComputers", () => {
  const COMPUTER = {
    identity: "mac-drive",
    name: "Mac",
    isOnline: true,
  } satisfies Partial<OwnComputer>;

  it("is empty while the computers are not read", () => {
    expect(savesOfComputers(undefined, { photos: undefined }).size).toBe(0);
  });

  it("keys what each computer has left by its identity, for those that say", () => {
    const computers: OwnComputer[] = [
      { ...COMPUTER, saves: { photosLeft: 42, albumsLeft: 0 } },
      { ...COMPUTER, identity: "laptop", name: "Laptop" },
    ];
    const saves = savesOfComputers(computers, { photos: undefined });
    expect([...saves.entries()]).toEqual([["mac-drive", { photosLeft: 42, albumsLeft: 0 }]]);
  });

  it("says nothing of everything before the photos are listed, so it is never too early", () => {
    const computers: OwnComputer[] = [{ ...COMPUTER, saves: { photosLeft: 0, albumsLeft: 0 } }];
    expect(savesOfComputers(computers, { photos: undefined }).size).toBe(0);
  });
});
