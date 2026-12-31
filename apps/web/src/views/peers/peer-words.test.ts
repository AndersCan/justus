import { describe, expect, it } from "vite-plus/test";
import { copy } from "../../copy/copy";
import type { Reach } from "./where-it-broke";
import { statusWords, troubleWords } from "./peer-words";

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
    expect(troubleWords(CONNECTED, { name: "Ann", isOwnComputer: false })).toBeUndefined();
    expect(troubleWords(CONNECTING, { name: "Ann", isOwnComputer: false })).toBeUndefined();
  });

  it("reads the offline texts, which name nobody", () => {
    const reach: Reach = { done: 0, trouble: "offline", side: "yours", isTrying: false };
    expect(troubleWords(reach, { name: "Ann", isOwnComputer: false })).toEqual({
      what: copy("peers.offline_what"),
      help: copy("peers.offline_help"),
    });
  });

  it("reads the not found texts with the name", () => {
    const reach: Reach = { done: 1, trouble: "notFound", side: "theirs", isTrying: false };
    expect(troubleWords(reach, { name: "Ann", isOwnComputer: false })).toEqual({
      what: copy("peers.not_found_what", { name: "Ann" }),
      help: copy("peers.open_justus_help", { name: "Ann" }),
    });
  });

  it("reads the no answer texts with the name", () => {
    const reach: Reach = { done: 2, trouble: "noAnswer", side: "theirs", isTrying: false };
    expect(troubleWords(reach, { name: "Ann", isOwnComputer: false })).toEqual({
      what: copy("peers.no_answer_what", { name: "Ann" }),
      help: copy("peers.open_justus_help", { name: "Ann" }),
    });
  });

  it("reads the blocked texts", () => {
    const reach: Reach = { done: 3, trouble: "blocked", side: "between", isTrying: false };
    expect(troubleWords(reach, { name: "Ann", isOwnComputer: false })).toEqual({
      what: copy("peers.blocked_what", { name: "Ann" }),
      help: copy("peers.blocked_help"),
    });
  });

  it("reads the must wait texts", () => {
    const reach: Reach = { done: 3, trouble: "mustWait", side: "between", isTrying: false };
    expect(troubleWords(reach, { name: "Ann", isOwnComputer: false })).toEqual({
      what: copy("peers.must_wait_what", { name: "Ann" }),
      help: copy("peers.by_itself_help"),
    });
  });

  it("reads the help of a computer of this person: Justus must be open on it", () => {
    const reach: Reach = { done: 1, trouble: "notFound", side: "theirs", isTrying: false };
    expect(troubleWords(reach, { name: "Mac", isOwnComputer: true })).toEqual({
      what: copy("peers.not_found_what", { name: "Mac" }),
      help: copy("peers.open_justus_computer_help", { name: "Mac" }),
    });
  });

  it("reads the unclear texts", () => {
    const reach: Reach = { done: 2, trouble: "unclear", isTrying: false };
    expect(troubleWords(reach, { name: "Ann", isOwnComputer: false })).toEqual({
      what: copy("peers.unclear_what"),
      help: copy("peers.by_itself_help"),
    });
  });
});
