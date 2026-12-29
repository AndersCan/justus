import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import { peopleMachine } from "./people-machine";

const make = recordRuns(peopleMachine);

test("Anna removes Nils and takes back the invite to Kim", async () => {
  const actor = make.create();
  actor.send({
    type: "CHANGE_PEOPLE",
    payload: { kind: "remove", folderId: "trip", memberKey: "nils" },
  });
  actor.inject({ type: "CHANGE_SAVED", payload: { isGone: false } });
  await actor.settled();
  actor.send({
    type: "CHANGE_PEOPLE",
    payload: { kind: "takeBackInvite", folderId: "trip", identity: "kim", name: "Kim" },
  });
  actor.inject({ type: "CHANGE_SAVED", payload: { isGone: false } });
  await actor.settled();
  expect(actor.state.name).toBe("resting");
});

test("Removing Nils fails, Anna sees why, and it is gone when she leaves the page", async () => {
  const actor = make.create();
  actor.send({
    type: "CHANGE_PEOPLE",
    payload: { kind: "remove", folderId: "trip", memberKey: "nils" },
  });
  actor.inject({ type: "PEOPLE_CHANGE_FAILED", payload: { message: "disk full" } });
  await actor.settled();
  expect(actor.state.name).toBe("changeNotSaved");
  actor.send({ type: "FORGET_FAILURE", payload: { folderId: "trip" } });
  await actor.settled();
  expect(actor.state.name).toBe("resting");
});

test("Anna opens the invite, shows the time and the QR code, and goes back to the link", async () => {
  const actor = make.create();
  actor.send({ type: "OPEN_INVITE" });
  actor.send({ type: "SHOW_INVITE_PART", payload: { part: "time" } });
  actor.send({ type: "SHOW_INVITE_PART", payload: { part: "qr" } });
  actor.send({ type: "SHOW_INVITE_PART", payload: { part: "link" } });
  expect(actor.snapshot().context.invitePart).toBe("link");
  actor.send({ type: "CLOSE_INVITE" });
  await actor.settled();
  expect(actor.snapshot().context.invitePart).toBeUndefined();
});

test("The Admin lets a Viewer add photos", async () => {
  const actor = make.create();
  actor.send({
    type: "CHANGE_PEOPLE",
    payload: { kind: "letAdd", folderId: "trip", memberKey: "ben", name: "Ben" },
  });
  actor.inject({ type: "CHANGE_SAVED", payload: { isGone: false } });
  await actor.settled();
  expect(actor.state.name).toBe("resting");
});
