import { expect, test } from "vite-plus/test";
import { type Contact, peopleOf } from "./contacts";

/** What a person is, where the test says nothing else. */
const NOTHING_KNOWN = { identities: [], peerKeys: [], inviteTopics: [] };

test("the contact with an identity names them, and what each album knows is kept", () => {
  const contacts: Contact[] = [
    { id: "p1", peerKey: "k-old", topic: "t-old", name: "Old", album: "Beach" },
    { id: "p1", identity: "id-1", peerKey: "k-new", topic: "t-new", name: "Ann", album: "Hike" },
  ];
  expect(peopleOf(contacts)).toEqual([
    {
      id: "p1",
      name: "Ann",
      albums: ["Beach", "Hike"],
      identities: ["id-1"],
      peerKeys: ["k-old", "k-new"],
      topics: ["t-old", "t-new"],
      inviteTopics: [],
      lookTopics: ["t-new"],
    },
  ]);
});

test("the first contact names them when none has an identity, and one topic is asked", () => {
  const contacts: Contact[] = [
    { id: "p2", topic: "t2", name: "Bo", album: "A" },
    { id: "p2", topic: "t3", name: "Other", album: "B" },
  ];
  expect(peopleOf(contacts)).toEqual([
    {
      ...NOTHING_KNOWN,
      id: "p2",
      name: "Bo",
      albums: ["A", "B"],
      topics: ["t2", "t3"],
      lookTopics: ["t2"],
    },
  ]);
});

test("somebody with a new phone is one person, looked for on a topic of each phone", () => {
  const contacts: Contact[] = [
    { id: "ann", identity: "old", topic: "t-old", name: "Ann", album: "A" },
    { id: "ann", identity: "new", topic: "t-new", name: "Ann", album: "B" },
    { id: "ann", identity: "new", topic: "t-new-2", name: "Ann", album: "C" },
  ];
  expect(peopleOf(contacts)).toEqual([
    {
      ...NOTHING_KNOWN,
      id: "ann",
      name: "Ann",
      albums: ["A", "B", "C"],
      identities: ["old", "new"],
      topics: ["t-old", "t-new", "t-new-2"],
      lookTopics: ["t-old", "t-new"],
    },
  ]);
});

test("an Admin is looked for on the invite only while no album is shared", () => {
  const asked: Contact = {
    id: "al",
    identity: "al",
    topic: "invite",
    isInvite: true,
    name: "Al",
    album: "",
  };
  const shared: Contact = { id: "al", identity: "al", topic: "t", name: "Al", album: "A" };
  const people = [peopleOf([asked]), peopleOf([asked, shared])].flat();
  expect(
    people.map(({ topics, inviteTopics, lookTopics }) => [topics, inviteTopics, lookTopics]),
  ).toEqual([
    [[], ["invite"], ["invite"]],
    [["t"], ["invite"], ["t"]],
  ]);
});

test("an empty name takes the first set name of the others", () => {
  const contacts: Contact[] = [
    { id: "p3", identity: "i3", topic: "t", name: "", album: "A" },
    { id: "p3", topic: "x", name: "", album: "B" },
    { id: "p3", topic: "y", name: "Cy", album: "C" },
  ];
  expect(peopleOf(contacts).map(({ name }) => name)).toEqual(["Cy"]);
});

test("albums are each name once, sorted, without the empty ones", () => {
  const albums = ["Zeta", "", "alpha", "Zeta", "Beta"];
  const contacts = albums.map((album): Contact => ({ id: "p5", topic: "t", name: "F", album }));
  expect(peopleOf(contacts).map((person) => person.albums)).toEqual([["alpha", "Beta", "Zeta"]]);
});

test("order is by name with localeCompare, somebody without a name last", () => {
  const contacts: Contact[] = [
    { id: "z", topic: "t", name: "", album: "A" },
    { id: "m", topic: "t", name: "Mo", album: "A" },
    { id: "a", topic: "t", name: "al", album: "A" },
  ];
  expect(peopleOf(contacts).map((person) => person.id)).toEqual(["a", "m", "z"]);
});

test("equal names are ordered by id", () => {
  const contacts: Contact[] = [
    { id: "b", topic: "t", name: "Sam", album: "A" },
    { id: "a", topic: "t", name: "Sam", album: "A" },
  ];
  expect(peopleOf(contacts).map((person) => person.id)).toEqual(["a", "b"]);
});

test("a computer of this person is a contact with no album, and its flag is kept", () => {
  const contacts: Contact[] = [
    { id: "mac", identity: "mac", topic: "t-mac", name: "Mac", album: "", isOwnComputer: true },
  ];
  const [person] = peopleOf(contacts);
  expect(person).toEqual({
    ...NOTHING_KNOWN,
    id: "mac",
    name: "Mac",
    albums: [],
    identities: ["mac"],
    topics: ["t-mac"],
    lookTopics: ["t-mac"],
    isOwnComputer: true,
  });
});

test("own computers come first, before named people, by name", () => {
  const contacts: Contact[] = [
    { id: "ann", identity: "ann", topic: "t-ann", name: "Ann", album: "A" },
    {
      id: "mac",
      identity: "mac",
      topic: "t-mac",
      name: "Zed's Mac",
      album: "",
      isOwnComputer: true,
    },
    { id: "ipad", identity: "ipad", topic: "t-ipad", name: "Ai", album: "", isOwnComputer: true },
  ];
  expect(peopleOf(contacts).map(({ id }) => id)).toEqual(["ipad", "mac", "ann"]);
});

test("somebody else is never marked as an own computer", () => {
  const contacts: Contact[] = [
    { id: "ann", identity: "ann", topic: "t-ann", name: "Ann", album: "A" },
  ];
  const [person] = peopleOf(contacts);
  expect(person && "isOwnComputer" in person).toBe(false);
});
