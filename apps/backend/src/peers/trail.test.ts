import { describe, expect, it } from "vite-plus/test";
import { createPhoneOwners, MOST_PHONES, troubleOf } from "./trail.ts";
import type { Person } from "./contacts.ts";

/** Maya, whose phone has proven nothing yet, in one album. */
function personOf(overrides: Partial<Person>): Person {
  return {
    id: "maya",
    name: "Maya",
    albums: ["Trip"],
    identities: [],
    peerKeys: [],
    topics: ["album-topic"],
    inviteTopics: [],
    lookTopics: [],
    ...overrides,
  };
}

describe("troubleOf", () => {
  it("says no-answer as noAnswer", () => {
    expect(troubleOf("no-answer")).toBe("noAnswer");
  });

  it("says no-direct-link and both-routers-changing as blocked", () => {
    expect([troubleOf("no-direct-link"), troubleOf("both-routers-changing")]).toEqual([
      "blocked",
      "blocked",
    ]);
  });

  it("says must-wait as mustWait", () => {
    expect(troubleOf("must-wait")).toBe("mustWait");
  });

  it("says stopped-early and other as unclear", () => {
    expect([troubleOf("stopped-early"), troubleOf("other")]).toEqual(["unclear", "unclear"]);
  });
});

describe("createPhoneOwners", () => {
  it("notes where a phone was found, and every other step changes nothing", () => {
    const owners = createPhoneOwners();
    owners.noteStep({ type: "answered", node: "n1" });
    owners.noteStep({ type: "lookedUp", topic: "t", phones: ["p1"] });
    owners.noteStep({ type: "dialing", peerKey: "p1" });
    owners.noteStep({ type: "dialFailed", peerKey: "p1", why: "other" });
    expect(owners.isPhoneOf("p1", { person: personOf({ topics: ["t"], identities: ["i"] }) })).toBe(
      false,
    );
    owners.noteStep({ type: "found", topic: "t", peerKey: "p1" });
    expect(owners.isPhoneOf("p1", { person: personOf({ topics: ["t"], identities: ["i"] }) })).toBe(
      true,
    );
  });

  it("notes who is behind an open connection, and an entry without identity changes nothing", () => {
    const owners = createPhoneOwners();
    owners.noteTraffic([{ peerKey: "p1", received: 0, sent: 0 }]);
    expect(owners.isPhoneOf("p1", { person: personOf({ identities: ["maya-id"] }) })).toBe(false);
    owners.noteTraffic([{ peerKey: "p1", identity: "maya-id", received: 0, sent: 0 }]);
    expect(owners.isPhoneOf("p1", { person: personOf({ identities: ["maya-id"] }) })).toBe(true);
  });

  it("says a phone is the person's only when its noted identity is the person's identity", () => {
    const owners = createPhoneOwners();
    owners.noteTraffic([{ peerKey: "p1", identity: "other-id", received: 0, sent: 0 }]);
    expect(
      owners.isPhoneOf("p1", { person: personOf({ peerKeys: ["p1"], identities: ["maya-id"] }) }),
    ).toBe(false);
  });

  it("says a phone is the person's when it is the person's peerKey", () => {
    const owners = createPhoneOwners();
    expect(owners.isPhoneOf("p9", { person: personOf({ peerKeys: ["p9"] }) })).toBe(true);
  });

  it("says a phone is the person's when the person has an identity and the phone was found on their topic", () => {
    const owners = createPhoneOwners();
    owners.noteStep({ type: "found", topic: "album-topic", peerKey: "p2" });
    expect(owners.isPhoneOf("p2", { person: personOf({ identities: ["maya-id"] }) })).toBe(true);
  });

  it("still knows whose phone it is after it was also found on an album's topic", () => {
    const owners = createPhoneOwners();
    owners.noteStep({ type: "found", topic: "maya-topic", peerKey: "p2" });
    owners.noteStep({ type: "found", topic: "album-topic", peerKey: "p2" });
    const person = personOf({ topics: ["maya-topic"], identities: ["maya-id"] });
    expect(owners.isPhoneOf("p2", { person })).toBe(true);
  });

  it("says a phone found where theirs announces itself is theirs, also before they said who they are", () => {
    const owners = createPhoneOwners();
    owners.noteStep({ type: "found", topic: "second-topic", peerKey: "p3" });
    const topics = ["album-topic", "second-topic"];
    expect(owners.isPhoneOf("p3", { person: personOf({ topics }) })).toBe(true);
    expect(owners.isPhoneOf("p4", { person: personOf({ topics }) })).toBe(false);
  });

  it("goes by the phone they had last while their identity is not known", () => {
    const owners = createPhoneOwners();
    owners.noteTraffic([{ peerKey: "p1", identity: "maya-id", received: 0, sent: 0 }]);
    expect(owners.isPhoneOf("p1", { person: personOf({ peerKeys: ["p1"] }) })).toBe(true);
  });

  it("forgets the phone heard of longest ago once more than MOST_PHONES are remembered", () => {
    const owners = createPhoneOwners();
    owners.noteStep({ type: "found", topic: "album-topic", peerKey: "oldest" });
    for (let index = 0; index < MOST_PHONES; index += 1) {
      owners.noteStep({ type: "found", topic: "other-topic", peerKey: `p${index}` });
    }
    const lastIndex = MOST_PHONES - 1;
    const newest = `p${lastIndex}`;
    const otherTopicPerson = personOf({ topics: ["other-topic"], identities: ["x"] });
    expect(owners.isPhoneOf("oldest", { person: personOf({ identities: ["maya-id"] }) })).toBe(
      false,
    );
    expect(owners.isPhoneOf("p0", { person: otherTopicPerson })).toBe(true);
    expect(owners.isPhoneOf(newest, { person: otherTopicPerson })).toBe(true);
  });

  it("knows both phones of somebody who has a new one", () => {
    const owners = createPhoneOwners();
    owners.noteTraffic([{ peerKey: "p-new", identity: "new-id", received: 0, sent: 0 }]);
    const person = personOf({ identities: ["old-id", "new-id"] });
    expect(owners.isPhoneOf("p-new", { person })).toBe(true);
  });

  it("takes a phone on an invite for theirs only as a guess, until it proves who it is", () => {
    const owners = createPhoneOwners();
    owners.noteStep({ type: "found", topic: "invite", peerKey: "p1" });
    const person = personOf({ topics: [], inviteTopics: ["invite"], identities: ["maya-id"] });
    function tellsOf(peerKey: string) {
      return {
        is: owners.isPhoneOf(peerKey, { person }),
        maybe: owners.mayBePhoneOf(peerKey, { person }),
        another: owners.isOfAnother(peerKey, { person }),
      };
    }
    const unproven = tellsOf("p1");
    owners.noteTraffic([{ peerKey: "p1", identity: "ben-id", received: 0, sent: 0 }]);
    expect({ unproven, ofBen: tellsOf("p1"), unheard: tellsOf("p2") }).toEqual({
      unproven: { is: false, maybe: true, another: false },
      ofBen: { is: false, maybe: false, another: true },
      unheard: { is: false, maybe: false, another: false },
    });
    owners.noteTraffic([{ peerKey: "p1", identity: "maya-id", received: 0, sent: 0 }]);
    expect(tellsOf("p1")).toEqual({ is: true, maybe: true, another: false });
  });
});
