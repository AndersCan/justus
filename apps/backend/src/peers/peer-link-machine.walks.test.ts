import { VirtualClock } from "@mantaq/core";
import { recordRuns } from "@mantaq/inspect/record";
import type { PeerLink } from "@justus/core";
import { expect, test } from "vite-plus/test";
import {
  linkClosed,
  linkOf,
  linkOpened,
  type PeerLinkActor,
  peerLinkMachine,
  phoneFound,
  phoneNotFound,
  TRY_LIMIT_MS,
  tryDropped,
  tryFailed,
  tryStarted,
} from "./peer-link-machine";

const make = recordRuns(peerLinkMachine);

type News = Parameters<PeerLinkActor["send"]>[0];
/** A wait in ms on the virtual clock, between two news. */
type Step = News | { waitMs: number };

/** Plays the steps and tells how Ada's phone stands with Ben after each one. */
async function playOn(...steps: Step[]): Promise<PeerLink[]> {
  const clock = VirtualClock();
  const actor = make.create({ clock });
  const links = steps.map((step) => {
    if ("waitMs" in step) clock.advance(step.waitMs);
    else actor.send(step);
    return linkOf(actor);
  });
  await actor.settled();
  return links;
}

const looking: PeerLink = { state: "looking" };
const connected: PeerLink = { state: "connected" };

test("Ada finds Ben's phone and connects to it", async () => {
  expect(await playOn(phoneFound.create(), linkOpened.create())).toEqual([
    { state: "trying" },
    connected,
  ]);
});

test("Nobody has seen Ben's phone, then he opens the app and Ada finds it", async () => {
  expect(await playOn(phoneNotFound.create(), phoneFound.create())).toEqual([
    { state: "stuck", trouble: "notFound" },
    { state: "trying" },
  ]);
});

test("Ben does not answer, so Ada's phone stops trying and says so", async () => {
  const noAnswer = tryFailed.create({ trouble: "noAnswer" });
  expect(await playOn(phoneFound.create(), tryStarted.create(), noAnswer)).toEqual([
    { state: "trying" },
    { state: "trying" },
    { state: "stuck", trouble: "noAnswer" },
  ]);
});

test("the networks block the link, and Ada's phone tries again while the reason stays readable", async () => {
  const blocked = tryFailed.create({ trouble: "blocked" });
  expect(await playOn(phoneFound.create(), blocked, tryStarted.create())).toEqual([
    { state: "trying" },
    { state: "stuck", trouble: "blocked" },
    { state: "trying", trouble: "blocked" },
  ]);
});

test("a try goes quiet for 20 s, and Ada's phone waits", async () => {
  expect(await playOn(phoneFound.create(), { waitMs: TRY_LIMIT_MS - 1 }, { waitMs: 1 })).toEqual([
    { state: "trying" },
    { state: "trying" },
    { state: "stuck", trouble: "mustWait" },
  ]);
});

test("the connection to Ben drops, and Ada's phone looks for him again", async () => {
  expect(await playOn(phoneFound.create(), linkOpened.create(), linkClosed.create())).toEqual([
    { state: "trying" },
    connected,
    looking,
  ]);
});

test("Ada puts Justus away mid-try, which blames nobody, and Ben is looked for again", async () => {
  const blocked = tryFailed.create({ trouble: "blocked" });
  const steps = [phoneFound.create(), blocked, tryStarted.create(), tryDropped.create()];
  expect(await playOn(...steps)).toEqual([
    { state: "trying" },
    { state: "stuck", trouble: "blocked" },
    { state: "trying", trouble: "blocked" },
    looking,
  ]);
});

test("the phone that did not answer turns out to be somebody else's, so Ben is looked for again", async () => {
  const noAnswer = tryFailed.create({ trouble: "noAnswer" });
  expect(await playOn(phoneFound.create(), noAnswer, tryDropped.create())).toEqual([
    { state: "trying" },
    { state: "stuck", trouble: "noAnswer" },
    looking,
  ]);
});

test("Ben calls Ada while she is stuck, and they connect", async () => {
  const noAnswer = tryFailed.create({ trouble: "noAnswer" });
  expect(await playOn(phoneFound.create(), noAnswer, linkOpened.create())).toEqual([
    { state: "trying" },
    { state: "stuck", trouble: "noAnswer" },
    connected,
  ]);
});

test("steps that change nothing while connected leave Ada connected to Ben", async () => {
  const steps: News[] = [
    phoneFound.create(),
    linkOpened.create(),
    phoneNotFound.create(),
    tryStarted.create(),
    tryFailed.create({ trouble: "blocked" }),
    phoneFound.create(),
  ];
  expect(await playOn(...steps)).toEqual([
    { state: "trying" },
    connected,
    connected,
    connected,
    connected,
    connected,
  ]);
});
