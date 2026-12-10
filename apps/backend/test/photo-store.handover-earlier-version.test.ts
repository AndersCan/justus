/**
 * Ben hands the album to Cy while Cy's copy of Ada's drive is behind the version Ben holds:
 * Cy's phone does not say "ready" (Ben may be the only holder) until its copy catches up.
 * A handover from an older phone lists no versions, so there is nothing to wait for.
 */
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import { describe, expect, it } from "vite-plus/test";
import { FakeLoopbackServer, fakeStoreDeps, joinAsMember } from "./fakes/fake-store-deps.ts";
import { createPhotoStore } from "../src/photo-store.ts";
import { join } from "node:path";
import type { P2pEvent } from "../src/p2p-log.ts";
import { writeFileSync } from "node:fs";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface Wait {
  check: () => boolean | Promise<boolean>;
  timeoutMs?: number;
}

async function until(options: Wait): Promise<void> {
  const deadline = Date.now() + (options.timeoutMs ?? 12_000);
  while (!(await options.check()) && Date.now() < deadline) await sleep(25);
  expect(await options.check()).toBe(true);
}

function present<Value>(value: Value): NonNullable<Value> {
  if (!value) throw new Error("expected a value");
  return value;
}

/** Ada hands to Ben; Cy joins too. Cy's copy of Ada's drive can be held back with `lag.behind`. */
async function benAdminsWithCyBehind(options: { benBlocksAda?: boolean } = {}) {
  const hub = createFakeHub();
  function phone(deviceName: string) {
    const events: P2pEvent[] = [];
    const node = addFakeNode(hub);
    setFakeNodeConnected({ hub, node, connected: true });
    function log(event: P2pEvent): void {
      events.push(event);
    }
    const deps = fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer(), log });
    return { deps, events, store: createPhotoStore(deps) };
  }
  const ada = phone("Ada");
  const ben = phone("Ben");
  const cyPhone = phone("Cy");
  function cyLogged(name: string): boolean {
    return cyPhone.events.some((logged) => logged.event === name);
  }
  const lag = { behind: false };
  const adaKeyBox: { hex?: string } = {};
  const open = cyPhone.deps.drives.open.bind(cyPhone.deps.drives);
  cyPhone.deps.drives.open = async (...args: Parameters<typeof open>) => {
    const result = await open(...args);
    const drive = result[1];
    if (drive) {
      const version = drive.version.bind(drive);
      drive.version = () => (lag.behind && drive.key === adaKeyBox.hex ? 0 : version());
    }
    return result;
  };
  // Ben's copy of Ada's drive is not opened (its open fails) while `benAda.blocked`, so Ben's
  // member drives lack it although `/earlier.json` still lists it.
  const benAda = { blocked: options.benBlocksAda === true };
  const benOpen = ben.deps.drives.open.bind(ben.deps.drives);
  ben.deps.drives.open = async (
    ...args: Parameters<typeof benOpen>
  ): ReturnType<typeof benOpen> => {
    if (benAda.blocked && args[0] === adaKeyBox.hex) return [new Error("not opened yet"), null];
    return benOpen(...args);
  };
  const phones = [ada, ben, cyPhone];
  await Promise.all(phones.map((each) => each.store.ready()));
  const created = await ada.store.createFolder("Trip");
  const { id: folderId, shareKey } = present(created[1]).folder;
  const display = join(ada.deps.cacheDir, "p.jpg");
  const thumb = join(ada.deps.cacheDir, "t.jpg");
  writeFileSync(display, new Uint8Array([1, 2, 3]));
  writeFileSync(thumb, new Uint8Array([4, 5]));
  expect((await ada.store.add(display, "p.jpg", folderId, { thumb }))[0]).toBeNull();
  const benKey = await joinAsMember(ada.store, folderId, ben.store, shareKey);
  const cyKey = await joinAsMember(ada.store, folderId, cyPhone.store, shareKey);
  await until({ check: async () => (await ada.store.status()).members.length === 3 });
  async function folderOf(member: typeof ben) {
    const { folders } = await member.store.folders();
    return present(folders.find((folder) => folder.name === "Trip"));
  }
  adaKeyBox.hex = (await ada.store.status()).members.find(
    (m: { key: string }) => m.key !== benKey && m.key !== cyKey,
  )?.key;
  expect((await ada.store.handOver(folderId, benKey))[0]).toBeNull();
  await until({ check: async () => (await folderOf(ben)).role === "creator", timeoutMs: 30_000 });

  lag.behind = true;
  async function handToCy(): Promise<void> {
    expect((await ben.store.handOver((await folderOf(ben)).id, cyKey))[0]).toBeNull();
  }
  async function close(): Promise<void> {
    await Promise.all(phones.map((each) => each.store.close()));
  }
  return { ben, benAda, cyLogged, lag, handToCy, close };
}

describe("a handover to a phone whose copy of an earlier Admin's drive is behind", () => {
  it("waits for that drive to reach the sender's version, then says ready", async () => {
    const world = await benAdminsWithCyBehind();
    await world.handToCy();
    await until({ check: () => world.cyLogged("handover.waiting"), timeoutMs: 30_000 });
    expect(world.cyLogged("handover.ready")).toBe(false);

    world.lag.behind = false;
    await until({ check: () => world.cyLogged("handover.ready"), timeoutMs: 30_000 });
    await world.close();
  }, 120_000);

  it("says ready without waiting when an older phone lists no versions", async () => {
    const world = await benAdminsWithCyBehind();
    const { network } = world.ben.deps;
    const send = network.sendAnswer.bind(network);
    network.sendAnswer = (...sending: Parameters<typeof send>) => {
      const [conn, answer] = sending;
      if (!("earlier" in answer)) return send(conn, answer);
      const withoutEarlier = { ...answer };
      delete withoutEarlier.earlier;
      return send(conn, withoutEarlier);
    };
    await world.handToCy();
    await until({ check: () => world.cyLogged("handover.ready"), timeoutMs: 30_000 });
    expect(world.cyLogged("handover.ready")).toBe(true);
    await world.close();
  }, 120_000);

  it("waits, and does not say ready, while its copy of the lists differs from the sender's", async () => {
    const world = await benAdminsWithCyBehind();
    world.lag.behind = false;
    const { network } = world.ben.deps;
    const send = network.sendAnswer.bind(network);
    network.sendAnswer = (...sending: Parameters<typeof send>) => {
      const [conn, answer] = sending;
      return send(conn, "digest" in answer ? { ...answer, digest: "0".repeat(64) } : answer);
    };
    await world.handToCy();
    await until({ check: () => world.cyLogged("handover.waiting"), timeoutMs: 30_000 });
    expect(world.cyLogged("handover.ready")).toBe(false);
    await world.close();
  }, 120_000);
});

describe("a handover whose sender has not opened an earlier drive the list names", () => {
  it("waits for that drive to reach its version, then says ready", async () => {
    const world = await benAdminsWithCyBehind({ benBlocksAda: true });
    world.benAda.blocked = false;
    await world.handToCy();
    await until({ check: () => world.cyLogged("handover.waiting"), timeoutMs: 30_000 });
    expect(world.cyLogged("handover.ready")).toBe(false);

    world.lag.behind = false;
    await until({ check: () => world.cyLogged("handover.ready"), timeoutMs: 30_000 });
    await world.close();
  }, 120_000);
});
