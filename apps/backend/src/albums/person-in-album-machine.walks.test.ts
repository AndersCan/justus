import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import { isGivenAlbum, NOBODY, personInAlbumMachine, standingOf } from "./person-in-album-machine";

const make = recordRuns(personInAlbumMachine);

type Walker = ReturnType<typeof make.create>;
type News = Parameters<Walker["send"]>[0];

const SEAT = { key: "ab".repeat(32), role: "member" } as const;

async function after(...news: News[]) {
  const actor = make.create({ start: NOBODY });
  for (const one of news) actor.send(one);
  await actor.settled();
  const { name } = standingOf(actor);
  return { name, isGiven: isGivenAlbum(name) };
}

const asks: News = { type: "askRead" };
const accepted: News = { type: "acceptStarted", payload: SEAT };
const seated: News = { type: "seated" };
const removeTapped: News = { type: "removeStarted" };
const listed: News = { type: "listsRead", payload: { says: "listed" } };
const absent: News = { type: "listsRead", payload: { says: "absent" } };

function note(says: "in" | "out", options: { counter: number }): News {
  return { type: "noteHeard", payload: { says, counter: options.counter } };
}

const letIn = [asks, accepted, note("in", { counter: 1 }), seated];

test("Ana asks, and gets no photo before Nils answers", async () => {
  expect(await after(asks)).toEqual({ name: "asked", isGiven: false });
});

test("Nils says no to Ana", async () => {
  expect(await after(asks, { type: "askGone" })).toEqual({ name: "unknown", isGiven: false });
});

test("Nils lets Ana in", async () => {
  expect(await after(...letIn)).toEqual({ name: "inAlbum", isGiven: true });
});

test("Nils's yes to Ana cannot be written, so she waits again", async () => {
  const couldNotWrite: News = { type: "seatFailed" };
  expect(await after(asks, accepted, couldNotWrite)).toEqual({ name: "asked", isGiven: false });
});

test("Nils removes Ana, and she gets nothing from the tap on", async () => {
  expect(await after(...letIn, removeTapped)).toEqual({ name: "removing", isGiven: false });
});

test("Nils removes Ana, and it is written down", async () => {
  const written = note("out", { counter: 2 });
  expect(await after(...letIn, removeTapped, written)).toEqual({ name: "removed", isGiven: false });
});

test("Nils's Remove of Ana cannot be written, so she stays", async () => {
  const takenBack: News = { type: "removeTakenBack" };
  expect(await after(...letIn, removeTapped, takenBack)).toEqual({
    name: "inAlbum",
    isGiven: true,
  });
});

test("Nils lets Ana in again after a Remove", async () => {
  const removed = [removeTapped, note("out", { counter: 2 })];
  const back = [asks, accepted, note("in", { counter: 3 }), seated];
  expect(await after(...letIn, ...removed, ...back)).toEqual({ name: "inAlbum", isGiven: true });
});

test("Ana leaves on her own", async () => {
  expect(await after(...letIn, { type: "leaveRead" })).toEqual({ name: "left", isGiven: false });
});

test("Ben's phone hears late that Ana was let in, after her Remove", async () => {
  const removed = note("out", { counter: 2 });
  const late = note("in", { counter: 1 });
  expect(await after(removed, late)).toEqual({ name: "removed", isGiven: false });
});

test("Ben's phone has only the lists, and Ana is no longer on them", async () => {
  expect(await after(listed, absent)).toEqual({ name: "left", isGiven: false });
});

test("Ben's phone has Ana's note before the lists name her", async () => {
  expect(await after(note("in", { counter: 1 }), absent)).toEqual({
    name: "inAlbum",
    isGiven: true,
  });
});
