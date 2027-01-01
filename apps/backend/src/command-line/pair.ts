import { buildComputerLink, type ComputersSummary, type ShownComputerCode } from "@justus/core";
import { ownerIdLine, ownerLine, ownIdLine } from "./command-texts";
import type { CommandCall, CommandPorts, ExitCode } from "./commands";
import { terminalQr } from "./terminal-qr";

type Owner = NonNullable<ComputersSummary["owner"]>;

interface PairPorts extends Pick<
  CommandPorts,
  "computers" | "onComputersChanged" | "hasWindow" | "folder" | "idOf"
> {
  /** With the name of the owner made safe to print. */
  readSummary(): Promise<ComputersSummary>;
  /** The ID of the phone this computer belongs to; undefined for none. */
  ownerIdIn(summary: ComputersSummary): string | undefined;
}

interface SayOwnerOptions {
  call: CommandCall;
  ownerId: string | undefined;
}

/** Whose computer this is, and the ID of their phone. */
function sayOwner(owner: Owner, options: SayOwnerOptions): void {
  const { call, ownerId } = options;
  call.client.say(ownerLine(owner));
  if (ownerId !== undefined) call.client.say(ownerIdLine(owner, { id: ownerId }));
}

interface SayOwnedOptions extends SayOwnerOptions, Pick<PairPorts, "hasWindow" | "folder"> {}

function sayOwned(owner: Owner, options: SayOwnedOptions): void {
  const { call, hasWindow, folder, ownerId } = options;
  const { client, isJson } = call;
  if (isJson) {
    client.say(JSON.stringify({ added: false, owner: owner.name, ownerId }));
    return;
  }
  sayOwner(owner, { call, ownerId });
  client.say("To add it to a phone again, open Justus here and choose");
  client.say("Settings › Your computers › Delete albums from this computer.");
  if (hasWindow) return;
  // Perhaps no window can be opened here at all.
  client.say("");
  if (!owner.isShutOut) {
    client.say("To get the albums on a new phone, choose Show code there. A computer");
    client.say("without a screen can't show that code: connect a screen first.");
    client.say("");
  }
  client.say("To start over without a screen, stop Justus and delete this folder:");
  client.say(folder);
  client.say("Photos and videos that are only there are gone for good.");
}

interface SayCodeOptions {
  call: CommandCall;
  idOf: PairPorts["idOf"];
}

function sayCode(code: ShownComputerCode, options: SayCodeOptions): void {
  const { call, idOf } = options;
  const { client, isJson, isTerminal } = call;
  const link = buildComputerLink(code);
  // Of the identity in the link, as the phone makes it.
  const id = idOf(code.computer);
  if (isJson) {
    client.say(JSON.stringify({ link, id, endsAt: new Date(code.endsAt).toISOString() }));
    return;
  }
  client.say(ownIdLine(id));
  client.say(
    "Compare it with the computer's ID on your phone. Not the same? Don't add this computer.",
  );
  client.say("");
  // The link first: the code must be in view as a whole, right above the cursor.
  client.say("Open this link on your phone within 15 minutes:");
  client.say(link);
  if (!isTerminal) return;
  client.say("");
  client.say("Or scan this with your phone's camera:");
  for (const line of terminalQr(link)) client.say(line);
}

function sayEnd(owner: Owner | undefined, options: SayOwnerOptions): void {
  const { call, ownerId } = options;
  const { client, isJson, program } = call;
  if (isJson) {
    client.say(JSON.stringify({ added: owner !== undefined, owner: owner?.name, ownerId }));
    return;
  }
  if (owner === undefined) {
    client.say(`This code no longer works. For a new one: ${program} pair`);
    return;
  }
  client.say("Added this computer.");
  sayOwner(owner, { call, ownerId });
  client.say("Keep Justus running here and open on the phone.");
  client.say(`To see how much is saved: ${program} status`);
}

/** Says once that a phone came with the code, as the window does. JSON says only the code and how it ended. */
function phoneSayer(call: CommandCall): () => void {
  const { client, isJson } = call;
  let isSaid = isJson;
  return () => {
    if (isSaid) return;
    isSaid = true;
    client.say("Found your phone.");
    client.say("Adding this computer.");
  };
}

/** Shows a code until a phone has added this computer, the code ends, or nobody waits any more. */
export async function pair(call: CommandCall, ports: PairPorts): Promise<ExitCode> {
  const { client, isJson } = call;
  const summary = await ports.readSummary();
  const { owner } = summary;
  if (owner) {
    sayOwned(owner, { ...ports, call, ownerId: ports.ownerIdIn(summary) });
    return 1;
  }
  const computers = await ports.computers();
  computers.showCode();
  const { code } = computers.read();
  if (code === undefined) {
    client.say(isJson ? JSON.stringify({ added: false }) : "Couldn't make a code. Try again.");
    return 1;
  }
  sayCode(code, { call, idOf: ports.idOf });

  const { secret } = code;
  function isShown(): boolean {
    return computers.read().code?.secret === secret;
  }
  const sayPhoneFound = phoneSayer(call);
  await new Promise<void>((resolve) => {
    const stop = ports.onComputersChanged(() => {
      if (computers.read().code?.isFound && isShown()) sayPhoneFound();
      if (isShown()) return;
      stop();
      resolve();
    });
    client.onGone(() => {
      stop();
      if (isShown()) computers.hideCode();
      resolve();
    });
  });
  const ended = await ports.readSummary();
  const { owner: newOwner } = ended;
  if (newOwner) sayPhoneFound();
  sayEnd(newOwner, { call, ownerId: ports.ownerIdIn(ended) });
  return newOwner ? 0 : 1;
}
