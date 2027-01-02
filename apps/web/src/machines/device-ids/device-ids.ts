import { gateway } from "../../gateway";
import { deviceIdsMachine, idIn, idNotRead, idRead } from "./device-ids-machine";

/** How often the backend is asked for one ID. */
const READ_ATTEMPTS = 10;
const READ_AGAIN_MS = 1_000;

export const deviceIdsActor = deviceIdsMachine.create({});

const reading = new Set<string>();

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** The words the backend makes of an identity; undefined when it did not say. */
async function askForId(identity: string): Promise<string | undefined> {
  const answer = await gateway.friends.words(identity).catch((error: unknown) => {
    console.error("deviceIds.words", error);
  });
  return answer?.[1]?.words?.theirs;
}

async function askUntilRead(identity: string): Promise<void> {
  for (let attempt = 1; attempt <= READ_ATTEMPTS; attempt += 1) {
    const id = await askForId(identity);
    if (id) {
      deviceIdsActor.send(idRead.create({ identity, id }));
      return;
    }
    deviceIdsActor.send(idNotRead.create({ identity }));
    await pause(READ_AGAIN_MS);
  }
}

/** Reads the ID of another phone or computer, once: `device` is the identity this one holds the other to. */
export async function readId(device: string): Promise<void> {
  const identity = device.toLowerCase();
  const isRead = idIn(deviceIdsActor.snapshot().context, { identity }) !== undefined;
  if (isRead || reading.has(identity)) return;
  reading.add(identity);
  await askUntilRead(identity);
  reading.delete(identity);
}
