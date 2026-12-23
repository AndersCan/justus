import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Corestore from "corestore";
import { expect, it, onTestFinished } from "vite-plus/test";
import { keepUsedCoresOpen } from "../src/adapters/used-cores.ts";

/** Corestore closes an idle core at its fourth look, one every 2 s. */
const LOOKS_BEFORE_CLOSE = 4;

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 50));
}

async function openStore(): Promise<any> {
  const dir = mkdtempSync(join(tmpdir(), "used-cores-"));
  const store: any = new Corestore(dir);
  onTestFinished(async () => {
    await store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await store.ready();
  return store;
}

/**
 * A core that is found idle right before its new session is counted, as when a peer asked for the core
 * while a drive was taking it up.
 */
async function takenUpWhileFoundIdle(store: any): Promise<any> {
  const first = store.get({ name: "photos" });
  await first.append(["a"]);
  const { key, core } = first;
  await first.close();
  const { state } = core;
  const addSession = state.addSession.bind(state);
  state.addSession = (session: unknown) => {
    core.checkIfIdle();
    addSession(session);
  };
  const session = store.get({ key });
  await session.ready();
  await settle();
  return session;
}

async function lookForIdle(store: any): Promise<void> {
  for (let look = 0; look < LOOKS_BEFORE_CLOSE; look++) store.cores._gcCycle();
  await settle();
}

it("a core that was found idle just before a drive had it stays in the store", async () => {
  const store = await openStore();
  keepUsedCoresOpen(store);
  const session = await takenUpWhileFoundIdle(store);
  await lookForIdle(store);
  expect(store.cores.get(session.discoveryKey)).toBe(session.core);
});

it("a core that nobody uses any more is still closed", async () => {
  const store = await openStore();
  keepUsedCoresOpen(store);
  const session = await takenUpWhileFoundIdle(store);
  await session.close();
  await settle();
  await lookForIdle(store);
  expect(store.cores.get(session.discoveryKey)).toBeNull();
});
