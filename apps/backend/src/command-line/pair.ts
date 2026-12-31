import { buildComputerLink, type ComputersSummary, type ShownComputerCode } from "@justus/core";
import { ownerLine } from "./command-texts";
import type { CommandCall, CommandPorts, ExitCode } from "./commands";
import { terminalQr } from "./terminal-qr";

type Owner = NonNullable<ComputersSummary["owner"]>;

interface PairPorts extends Pick<
  CommandPorts,
  "computers" | "onComputersChanged" | "hasWindow" | "folder"
> {
  /** With the name of the owner made safe to print. */
  readSummary(): Promise<ComputersSummary>;
}

interface SayOwnedOptions extends Pick<PairPorts, "hasWindow" | "folder"> {
  call: CommandCall;
}

function sayOwned(owner: Owner, options: SayOwnedOptions): void {
  const { call, hasWindow, folder } = options;
  const { client, isJson } = call;
  if (isJson) {
    client.say(JSON.stringify({ added: false, owner: owner.name }));
    return;
  }
  client.say(ownerLine(owner));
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

function sayCode(code: ShownComputerCode, call: CommandCall): void {
  const { client, isJson, isTerminal } = call;
  const link = buildComputerLink(code);
  if (isJson) {
    client.say(JSON.stringify({ link, endsAt: new Date(code.endsAt).toISOString() }));
    return;
  }
  // The link first: the code must be in view as a whole, right above the cursor.
  client.say("Open this link on your phone within 15 minutes:");
  client.say(link);
  if (!isTerminal) return;
  client.say("");
  client.say("Or scan this with your phone's camera:");
  for (const line of terminalQr(link)) client.say(line);
}

function sayEnd(owner: Owner | undefined, call: CommandCall): void {
  const { client, isJson, program } = call;
  if (isJson) {
    client.say(JSON.stringify({ added: owner !== undefined, owner: owner?.name }));
    return;
  }
  if (owner === undefined) {
    client.say(`This code no longer works. For a new one: ${program} pair`);
    return;
  }
  client.say("Added this computer.");
  client.say(ownerLine(owner));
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
  const { owner } = await ports.readSummary();
  if (owner) {
    sayOwned(owner, { ...ports, call });
    return 1;
  }
  const computers = await ports.computers();
  computers.showCode();
  const { code } = computers.read();
  if (code === undefined) {
    client.say(isJson ? JSON.stringify({ added: false }) : "Couldn't make a code. Try again.");
    return 1;
  }
  sayCode(code, call);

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
  const { owner: newOwner } = await ports.readSummary();
  if (newOwner) sayPhoneFound();
  sayEnd(newOwner, call);
  return newOwner ? 0 : 1;
}
