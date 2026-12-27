/**
 * Bare entry: runs every shared p2p scenario with the real bare-* deps.
 * Started by `scripts/test-bare.ts` as `bare <bundle> dir=<scratch> [only=<substr>]`.
 * Exits non-zero if any scenario fails.
 */
import { bareNet, barePeerWorlds, bareWiredWorlds, bareWorld } from "./net.ts";
import { cases } from "../contracts/drive-store.contract.ts";
import { cases as peerCases } from "../contracts/peer-network.contract.ts";
import { cases as wiredCases } from "../contracts/wired.contract.ts";
import { cases as filesCases } from "../contracts/files.contract.ts";
import { cases as lazyMediaCases } from "../contracts/lazy-media.contract.ts";
import { cases as videoMediaCases } from "../contracts/video-media.contract.ts";
import { bareLazyMedia } from "./lazy-media.ts";
import { cases as videoUploadCases } from "../contracts/video-upload.contract.ts";
import { bareVideoUpload } from "./video-upload.ts";
import { bareVideoMedia } from "./video-media.ts";
import { createBareFiles } from "../../src/adapters/bare-files.ts";
import bareFs from "bare-fs";
import { makeCheck, scenarios } from "../p2p-scenarios.ts";
import { askForFormatMachine } from "../../src/originals/ask-for-format-machine.ts";
import { clearPhotosMachine } from "../../src/originals/clear-photos-machine.ts";
import { VirtualClock } from "@mantaq/core";
import { personInAlbumMachine } from "../../src/albums/person-in-album-machine.ts";
import { membershipMachine } from "../../src/membership/membership-machine.ts";
import { Either } from "@mantaq/utils";

declare const Bare: {
  argv: string[];
  exit(code?: number): never;
  on(event: "unhandledRejection", handler: (thrown: unknown) => void): void;
};

const arg = (name: string) =>
  Bare.argv.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1);

const root = arg("dir");
if (!root) {
  console.error("test-bare: missing dir=<scratch>");
  Bare.exit(2);
}
const only = arg("only");
// Longer than the longest single wait a scenario makes (60s in `move:` scenarios), so a slow runner fails on that wait's message, not here.
const SCENARIO_TIMEOUT_MS = 180_000;

let failed = 0;
let letThrough = 0;
/** What a read of a closing drive rejects with. */
const CLOSING_CODES: ReadonlySet<unknown> = new Set(["SESSION_CLOSED", "REQUEST_CANCELLED"]);
/** The functions of `hyper-drive-store.ts` that read a drive's small files. */
const DRIVE_READ = /^\s+at (?:async )?(?:readSmallNow|entryWithin) /m;
/** WORKAROUND(#1629): Bare calls a rejection uncaught although it has a handler, when a connection closes in the same turn. Only a drive read that fails so is let through. */
Bare.on("unhandledRejection", (thrown) => {
  const isError = thrown instanceof Error;
  const text = isError ? (thrown.stack ?? thrown.message) : String(thrown);
  const isClosing = isError && "code" in thrown && CLOSING_CODES.has(thrown.code);
  const isLetThrough = isClosing && DRIVE_READ.test(text);
  if (isLetThrough) letThrough++;
  else failed++;
  console.log(`${isLetThrough ? "note" : "FAIL"} uncaught rejection: ${text}`);
});
for (const s of scenarios) {
  if (only && !s.name.includes(only)) continue;
  if (s.limitation) {
    console.log(`skip ${s.name} (${s.limitation})`);
    continue;
  }
  const started = Date.now();
  const net = await bareNet(`${root}/${scenarios.indexOf(s)}`);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      s.run(net, makeCheck()),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`scenario timed out after ${SCENARIO_TIMEOUT_MS}ms`)),
          SCENARIO_TIMEOUT_MS,
        );
      }),
    ]);
    console.log(`ok   ${s.name} (${Date.now() - started}ms)`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${s.name}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
  } finally {
    clearTimeout(timer);
    // Best effort: a hung teardown must not mask the verdict.
    await Promise.race([net.destroy(), new Promise((r) => setTimeout(r, 5_000))]).catch(() => {});
  }
}
const CASE_TIMEOUT_MS = 30_000;
const worlds = await bareWorld(`${root}/drive`);
for (const c of cases) {
  if (only && !c.name.includes(only)) continue;
  const started = Date.now();
  const world = worlds.world();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      c.run(world, makeCheck()),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`case timed out after ${CASE_TIMEOUT_MS}ms`)),
          CASE_TIMEOUT_MS,
        );
      }),
    ]);
    console.log(`ok   drive-store: ${c.name} (${Date.now() - started}ms)`);
  } catch (e) {
    failed++;
    console.log(
      `FAIL drive-store: ${c.name}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`,
    );
  } finally {
    clearTimeout(timer);
  }
}
const files = createBareFiles();
for (const c of filesCases) {
  if (only && !c.name.includes(only)) continue;
  const started = Date.now();
  const dir = `${root}/files-${filesCases.indexOf(c)}`;
  files.fs.mkdirSync(dir, { recursive: true });
  try {
    await c.run(
      { ...files, dir, symlink: (target, link) => bareFs.symlinkSync(target, link) },
      makeCheck(),
    );
    console.log(`ok   files: ${c.name} (${Date.now() - started}ms)`);
  } catch (e) {
    failed++;
    console.log(
      `FAIL files: ${c.name}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`,
    );
  }
}
const lazyMedia = await bareLazyMedia();
for (const c of lazyMediaCases) {
  if (only && !c.name.includes(only)) continue;
  const started = Date.now();
  const dir = `${root}/lazy-media-${lazyMediaCases.indexOf(c)}`;
  files.fs.mkdirSync(dir, { recursive: true });
  try {
    await c.run(lazyMedia.world({ ...files, dir }), makeCheck());
    console.log(`ok   lazy-media: ${c.name} (${Date.now() - started}ms)`);
  } catch (e) {
    failed++;
    console.log(
      `FAIL lazy-media: ${c.name}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`,
    );
  }
}
await Promise.race([lazyMedia.destroy(), new Promise((r) => setTimeout(r, 5_000))]).catch(() => {});
for (const c of videoUploadCases) {
  if (only && !c.name.includes(only)) continue;
  const started = Date.now();
  let destroy = async () => {};
  try {
    const mp4Path = arg("mp4") ?? "";
    const upload = await bareVideoUpload({ root: `${root}/video-upload-${started}`, mp4Path });
    destroy = upload.destroy;
    await Promise.race([
      c.run(upload.world, makeCheck()),
      new Promise((_, reject) => {
        setTimeout(() => reject(new Error("case timed out")), SCENARIO_TIMEOUT_MS);
      }),
    ]);
    console.log(`ok   video-upload: ${c.name} (${Date.now() - started}ms)`);
  } catch (e) {
    failed++;
    console.log(
      `FAIL video-upload: ${c.name}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`,
    );
  }
  await Promise.race([destroy(), new Promise((r) => setTimeout(r, 5_000))]).catch(() => {});
}
const videoMedia = await bareVideoMedia();
for (const c of videoMediaCases) {
  if (only && !c.name.includes(only)) continue;
  const started = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      c.run(videoMedia.world(worlds.world()), makeCheck()),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`case timed out after ${CASE_TIMEOUT_MS}ms`)),
          CASE_TIMEOUT_MS,
        );
      }),
    ]);
    console.log(`ok   video-media: ${c.name} (${Date.now() - started}ms)`);
  } catch (e) {
    failed++;
    console.log(
      `FAIL video-media: ${c.name}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`,
    );
  } finally {
    clearTimeout(timer);
  }
}
await Promise.race([videoMedia.destroy(), new Promise((r) => setTimeout(r, 5_000))]).catch(
  () => {},
);
await Promise.race([worlds.destroy(), new Promise((r) => setTimeout(r, 5_000))]).catch(() => {});
const peerWorlds = await barePeerWorlds(root);
for (const c of peerCases) {
  if (only && !c.name.includes(only)) continue;
  const started = Date.now();
  const world = peerWorlds.world();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      c.run(world, makeCheck()),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`case timed out after ${CASE_TIMEOUT_MS}ms`)),
          CASE_TIMEOUT_MS,
        );
      }),
    ]);
    console.log(`ok   peer-network: ${c.name} (${Date.now() - started}ms)`);
  } catch (e) {
    failed++;
    console.log(
      `FAIL peer-network: ${c.name}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`,
    );
  } finally {
    clearTimeout(timer);
    await Promise.race([world.close(), new Promise((r) => setTimeout(r, 5_000))]).catch(() => {});
  }
}
await Promise.race([peerWorlds.destroy(), new Promise((r) => setTimeout(r, 5_000))]).catch(
  () => {},
);
const wiredWorlds = await bareWiredWorlds(root);
for (const c of wiredCases) {
  if (only && !c.name.includes(only)) continue;
  const started = Date.now();
  const world = wiredWorlds.world();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      c.run(world, makeCheck()),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`case timed out after ${CASE_TIMEOUT_MS}ms`)),
          CASE_TIMEOUT_MS,
        );
      }),
    ]);
    console.log(`ok   wired: ${c.name} (${Date.now() - started}ms)`);
  } catch (e) {
    failed++;
    console.log(
      `FAIL wired: ${c.name}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`,
    );
  } finally {
    clearTimeout(timer);
    await Promise.race([world.close(), new Promise((r) => setTimeout(r, 5_000))]).catch(() => {});
  }
}
await Promise.race([wiredWorlds.destroy(), new Promise((r) => setTimeout(r, 5_000))]).catch(
  () => {},
);
{
  const started = Date.now();
  try {
    const actor = membershipMachine.create({
      port: {
        makeCollaborator: () => Promise.resolve(Either.right()),
        markLeft: () => Promise.resolve(Either.right()),
      },
    });
    const states: string[] = [];
    actor.send({ type: "makeCollaborator" });
    await actor.settled();
    states.push(String(actor.state.name));
    actor.send({ type: "leftNoteRead", payload: { leftAt: 2 } });
    await actor.settled();
    states.push(String(actor.state.name));
    const got = states.join(",");
    if (got !== "collaboratorInAlbum,leftAlbum") throw new Error(`unexpected states ${got}`);
    console.log(`ok   membership-machine: make Collaborator, leave (${Date.now() - started}ms)`);
  } catch (e) {
    failed++;
    console.log(
      `FAIL membership-machine: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`,
    );
  }
}
{
  const started = Date.now();
  try {
    const actor = personInAlbumMachine.create({});
    const seat = { key: "ab".repeat(32), role: "member" } as const;
    const states: string[] = [];
    actor.send({ type: "acceptStarted", payload: seat });
    states.push(String(actor.state.name));
    actor.send({ type: "seated" });
    states.push(String(actor.state.name));
    actor.send({ type: "removeStarted" });
    actor.send({ type: "noteHeard", payload: { says: "out", counter: 2 } });
    states.push(String(actor.state.name));
    const got = states.join(",");
    if (got !== "lettingIn,inAlbum,removed") throw new Error(`unexpected states ${got}`);
    console.log(`ok   person-in-album-machine: accept, Remove (${Date.now() - started}ms)`);
  } catch (e) {
    failed++;
    console.log(
      `FAIL person-in-album-machine: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`,
    );
  }
}
{
  const started = Date.now();
  try {
    const clearing = clearPhotosMachine.create({ clock: VirtualClock(), ids: ["p1"] });
    await clearing.settled();
    clearing.send({ type: "phoneConfirmed", payload: { ids: ["p1"] } });
    await clearing.settled();
    const asking = askForFormatMachine.create({ clock: VirtualClock(), phones: ["own", "ben"] });
    asking.send({ type: "phoneRefused", payload: { phone: "own", why: "cannot" } });
    asking.send({ type: "jpegMade", payload: { phone: "ben", path: "/made/p1/1.jpg" } });
    await asking.settled();
    const got = `${clearing.state.name},${asking.state.name}`;
    if (got !== "clearedAll,gotJpeg") throw new Error(`unexpected states ${got}`);
    console.log(`ok   originals machines: clear, ask for a JPEG (${Date.now() - started}ms)`);
  } catch (e) {
    failed++;
    console.log(
      `FAIL originals machines: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`,
    );
  }
}
console.log(`${letThrough} uncaught rejection(s) of a drive read let through (#1629)`);
console.log(failed ? `${failed} scenario(s) or case(s) failed` : "all scenarios passed");
Bare.exit(failed ? 1 : 0);
