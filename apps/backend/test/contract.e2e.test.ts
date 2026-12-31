/**
 * Backend-to-web contract, checked against real backend output from a real swarm.
 * Every invoke result and `photos.changed` push must pass the `@justus/core`
 * validators and match the fixture `packages/core/fixtures/backend-payloads.json`,
 * which web tests replay. Regenerate it with
 * `JUSTUS_UPDATE_FIXTURES=1 vp test run apps/backend/test/contract.e2e.test.ts`.
 */
import { afterEach, describe, expect, it } from "vite-plus/test";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkPhotoChanged,
  checkPhotoResult,
  photoResultSchemas,
} from "../../../packages/core/src/photos/contract.ts";
import { createPhotosPlugin } from "../src/photos-plugin.ts";
import { gridPicture, photoOf } from "./originals-files.ts";
import type { PhotoStore } from "../src/photo-store.ts";
import { eventually, realNet } from "./real-peers.ts";

const CLIP = fileURLToPath(
  new URL("../../../packages/core/fixtures/video/clean.mp4", import.meta.url),
);
const FIXTURE = fileURLToPath(
  new URL("../../../packages/core/fixtures/backend-payloads.json", import.meta.url),
);

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

type Captured = Record<string, unknown[]>;

/** Stable stand-ins for values that differ per run, so a fixture is diffable. */
function canonicalise(value: unknown, seen: Map<string, string>): unknown {
  if (typeof value === "string") {
    return value.replace(/[0-9a-f]{64}/g, (m) => {
      if (!seen.has(m)) seen.set(m, (seen.size + 1).toString(16).padStart(2, "0").repeat(32));
      return seen.get(m)!;
    });
  }
  if (typeof value === "number") return value > 1e11 ? 1_700_000_000_000 : value;
  if (Array.isArray(value)) return value.map((v) => canonicalise(v, seen));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, canonicalise(v, seen)]));
  }
  return value;
}

/** The staged route is named by a digest of the picked file's temp path, and Downloads is a temp folder: fixed here, so the fixture is stable. */
function withoutTempPath(name: string, result: any): unknown {
  if (name === "photos.saveOut") return { ...result, folder: "/home/ada/Downloads" };
  if (name !== "photos.readStaged") return result;
  return { picture: result.picture.replace(/[0-9a-f]{32}\.jpg$/, "0".repeat(32) + ".jpg") };
}

/** `path:type` lines; array indices collapse so list length is irrelevant. */
function shapeOf(value: unknown, path = "$", out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    out.add(`${path}:array`);
    for (const v of value) shapeOf(v, `${path}[]`, out);
  } else if (value && typeof value === "object") {
    out.add(`${path}:object`);
    for (const [k, v] of Object.entries(value)) {
      // A field without a value is not sent, as in JSON.
      if (v !== undefined) shapeOf(v, `${path}.${k}`, out);
    }
  } else out.add(`${path}:${value === null ? "null" : typeof value}`);
  return out;
}

/**
 * These answer with the status too. Whether somebody is on at that moment, and so whether they have a
 * `lastSeenAt`, differs per run: a field the fixture has for `photos.status` is known for them as well.
 */
function asStatus(line: string): string {
  return line.replace(/^\$\.results\.photos\.(setActive|join)\[\]/, "$.results.photos.status[]");
}

/** Whether a helper was met before the album list was read differs per run, and so whether it has a `lastSeenAt`; core's schema has the field as optional. */
function isHelperSeen(line: string): boolean {
  return line.endsWith(".helper.lastSeenAt:number");
}

describe("backend -> web contract, from real backend output", () => {
  it("every payload passes the core validators and matches the checked-in fixture", async () => {
    const net = await realNet();
    cleanups.push(() => net.destroy());
    const admin = await net.peer("Phone", undefined, { pictures: true });
    const joiner = await net.peer("Desktop");
    const asker = await net.peer("Tablet");
    const watcher = await net.peer("Watcher");

    const captured: Captured = {};
    const plugin = (store: PhotoStore) => {
      const bare = createPhotosPlugin({ store, checkContract: true }).runtimes!.bare!;
      return async (name: string, args: Record<string, unknown> = {}, payload?: Uint8Array) => {
        const [err, result] = (await bare.invoke!(name, args, { payload } as never)) as [
          Error | null,
          unknown,
        ];
        // The plugin already asserts (checkContract): surface its message.
        expect(err?.message ?? null, name).toBeNull();
        expect(checkPhotoResult(name, result), name).toBeNull();
        (captured[name] ??= []).push(withoutTempPath(name, result));
        return result as any;
      };
    };
    const a = plugin(admin.store);
    const b = plugin(joiner.store);
    const c = plugin(asker.store);
    const w = plugin(watcher.store);

    // A fresh device: no folders, and an empty (not null) active id.
    await a("photos.folders");
    const { folder } = await a("photos.createFolder", { name: "Contract" });
    await a("photos.setActive", { folderId: folder.id });
    await a("photos.setName", { name: "Phone" });
    await a("photos.pictures");
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]).toString("base64");
    await a("photos.setPicture", { picture: `data:image/jpeg;base64,${jpeg}` });
    await a("photos.pictures");
    const adminCache = join(admin.storageDir, "cache");
    mkdirSync(adminCache, { recursive: true });
    const [picture, thumb] = [join(adminCache, "a.jpg"), join(adminCache, "a-thumb.jpg")];
    writeFileSync(picture, new Uint8Array([211, 2, 3]));
    writeFileSync(thumb, new Uint8Array([211, 2]));
    const photo = await a("photos.add", {
      path: picture,
      thumb,
      name: "a.jpg",
      folderId: folder.id,
    });
    await a("photos.readStaged", { path: picture });
    await a("photos.discardStaged", { paths: [picture, thumb] });
    const cover = `${photo.member.key}:${photo.id}`;
    await a("photos.setCover", { folderId: folder.id, cover });
    await a("photos.list", { all: true });
    await a("photos.status");
    await a("photos.folders");

    // The joiner asks with the Admin's invite code; the album key only comes
    // back once the Admin accepts the ask.
    const code = (await a("photos.folders")).folders.find((f: any) => f.id === folder.id).invite
      .code;
    await b("photos.ask", {
      code,
      owner: (admin.store.debugState() as { identityDrive: string }).identityDrive,
      albumName: "Contract",
      ownerName: "Phone",
    });
    await b("photos.status");
    await b("photos.folders");
    const { requests } = await eventually(
      () => a("photos.requests"),
      (r: any) => r.requests.length === 1,
      "the join request on the Admin",
    );
    await a("photos.respond", {
      folderId: folder.id,
      requesterKey: requests[0].requesterKey,
      askedBy: requests[0].requesterIdentity,
      approve: true,
    });
    await eventually(
      () => b("photos.folders"),
      (r: any) => r.folders[0]?.role === "member" && !r.folders[0]?.pending,
      "the joiner's upgrade to member",
    );
    await eventually(
      () => b("photos.list"),
      (l: any) => l.photos.length === 1,
      "the Admin's photo on the joiner",
    );
    await a("photos.status");
    await a("photos.remove", { id: photo.id, folderId: folder.id });
    await a("photos.removeMember", { folderId: folder.id, memberKey: requests[0].requesterKey });
    // The removed phone takes the album off itself.
    const joinerAlbum = (await b("photos.folders")).folders[0];
    await b("photos.leaveAlbum", { folderId: joinerAlbum.id });

    const { folders } = await a("photos.folders");
    const invite = folders[0].invite;
    expect(invite, "the creator's folder carries its invite").toBeDefined();
    // A Viewer asks through the invite code, then the Admin lets them add photos.
    const linkEnd = Math.floor((Date.now() + 3_600_000) / 1000) * 1000;
    await a("photos.saveInviteLink", { folderId: folder.id, expiresAt: linkEnd });
    await w("photos.ask", {
      code: invite.code,
      owner: invite.owner,
      albumName: "Contract",
      ownerName: "Phone",
      linkEnd,
    });
    const viewerAsk = await eventually(
      () => a("photos.requests"),
      (r: any) => r.requests.length === 1,
      "the Viewer's ask on the Admin",
    );
    expect(viewerAsk.requests[0].link.endsAt).toBe(linkEnd);
    // The Admin's album list while the link ask is pending: its ask carries linkEnd.
    await a("photos.folders");
    // The asker's own list too: its waiting ask carries linkEnd.
    expect((await w("photos.folders")).asks[0].linkEnd).toBe(linkEnd);
    await a("photos.respond", {
      folderId: folder.id,
      requesterKey: viewerAsk.requests[0].requesterKey,
      askedBy: viewerAsk.requests[0].requesterIdentity,
      approve: true,
      role: "reader",
    });
    await a("photos.makeMember", {
      folderId: folder.id,
      memberKey: viewerAsk.requests[0].requesterKey,
    });
    await a("photos.makeViewer", {
      folderId: folder.id,
      memberKey: viewerAsk.requests[0].requesterKey,
    });
    // The Viewer asks the Admin to let them add photos.
    const watcherFolders = await eventually(
      () => w("photos.folders"),
      (r: any) => r.folders.length === 1 && !r.folders[0].pending,
      "the Viewer's phone has the album",
    );
    const watcherFolder = watcherFolders.folders[0];
    await w("photos.setActive", { folderId: watcherFolder.id });
    await eventually(
      () => w("photos.status"),
      (r: any) => r.members.some((m: any) => m.viewer === true),
      "the Viewer's own phone lists it as a Viewer",
    );
    const asked = await w("photos.askToAddPhotos", { folderId: watcherFolder.id });
    const waiting = await eventually(
      () => a("photos.status"),
      (r: any) => r.members.some((m: any) => m.askedToAdd !== undefined),
      "Ada's phone shows the Viewer's ask",
    );
    const viewerKey = waiting.members.find((m: any) => m.askedToAdd !== undefined).key;
    await a("photos.putAskAway", {
      folderId: folder.id,
      memberKey: viewerKey,
      askedAt: asked.askedAt,
    });
    await eventually(
      () => w("photos.folders"),
      (r: any) => r.folders.some((f: any) => f.id === watcherFolder.id && f.askPutAway === true),
      "the Viewer's phone shows the ask put away",
    );
    // The Admin turns Sharing off for the Viewer, and on again.
    const viewer = { folderId: folder.id, memberKey: viewerKey };
    await a("photos.setSharing", { ...viewer, isOn: false });
    const shown = await a("photos.status");
    expect(shown.members.find((m: any) => m.key === viewerKey).isSharingOff).toBe(true);
    const viewersAlbum = (r: any) => r.folders.find((f: any) => f.id === watcherFolder.id);
    await eventually(
      () => w("photos.folders"),
      (r: any) => viewersAlbum(r).isSharingOff === true,
      "the Viewer's phone has Sharing off",
    );
    await a("photos.setSharing", { ...viewer, isOn: true });
    await eventually(
      () => w("photos.folders"),
      (r: any) => viewersAlbum(r).isSharingOff === undefined,
      "the Viewer's phone has Sharing on again",
    );

    // A stranger asks, is declined, taps OK, and the same link asks again.
    const ask = {
      code: invite.code,
      owner: invite.owner,
      albumName: "Contract",
      ownerName: "Phone",
    };
    await c("photos.ask", ask);
    const first = await eventually(
      () => a("photos.requests"),
      (r: any) => r.requests.length === 1,
      "the stranger's first ask on the Admin",
    );
    await a("photos.respond", {
      folderId: folder.id,
      requesterKey: first.requests[0].requesterKey,
      askedBy: first.requests[0].requesterIdentity,
      approve: false,
    });
    await eventually(
      () => c("photos.folders"),
      (r: any) => r.asks[0]?.status === "declined",
      "the decline on the asker",
    );
    await c("photos.dismissDeclinedAsk", { code: invite.code });
    expect((await c("photos.folders")).asks).toEqual([]);
    // A joiner takes back a waiting request.
    await c("photos.ask", {
      code: invite.code,
      owner: invite.owner,
      albumName: "Contract",
      ownerName: "Phone",
    });
    await c("photos.cancelAsk", { code: invite.code });
    expect((await c("photos.folders")).asks).toEqual([]);
    // A joiner checks whether the link was turned off.
    await c("photos.linkTurnedOff", { code: invite.code, owner: invite.owner });
    // A stranger asks through the album's invite code.
    await c("photos.ask", {
      code: invite.code,
      owner: invite.owner,
      albumName: "Contract",
      ownerName: "Phone",
    });
    await c("photos.folders");
    // The Admin invites the asker's phone by its key.
    await a("photos.offerAlbum", {
      folderId: folder.id,
      identity: (asker.store.debugState() as { identityDrive: string }).identityDrive,
    });
    // The asker taps Join on it and lands in the album.
    const { offers } = await eventually(
      () => c("photos.folders"),
      (r: any) => r.offers.length === 1,
      "the invite on the asker",
    );
    await c("photos.joinOffer", { code: offers[0].code, owner: offers[0].owner });
    await eventually(
      () => c("photos.folders"),
      (r: any) => r.folders.length === 1 && !r.folders[0].pending,
      "the asker in the album",
    );
    const askerIdentity = (asker.store.debugState() as { identityDrive: string }).identityDrive;
    // The Admin names them as the helper, and hears from their phone that it takes asks.
    await a("photos.setHelper", { identity: askerIdentity });
    await eventually(
      () => a("photos.folders"),
      (r: any) => {
        const helper = r.folders.find((f: any) => f.id === folder.id)?.helper;
        return helper?.state === "ready" && helper.key && helper.name;
      },
      "the helper to be ready",
    );
    // The asker declines a second invite, and the Admin clears it.
    const second = await a("photos.createFolder", { name: "Declined" });
    await a("photos.offerAlbum", { folderId: second.folder.id, identity: askerIdentity });
    const second_offers = await eventually(
      () => c("photos.folders"),
      (r: any) => r.offers.length === 1,
      "the second invite on the asker",
    );
    await c("photos.declineOffer", {
      code: second_offers.offers[0].code,
      owner: second_offers.offers[0].owner,
    });
    await eventually(
      () => a("photos.folders"),
      (r: any) => r.folders.some((f: any) => f.declinedFriends?.length === 1),
      "the declined friend on the Admin",
    );
    await a("photos.clearDeclinedFriend", { folderId: second.folder.id, identity: askerIdentity });
    // The Admin invites a friend who is away, then takes the invite back.
    const away = "ab".repeat(32);
    await a("photos.offerAlbum", { folderId: folder.id, identity: away });
    await a("photos.takeBackOffer", { folderId: folder.id, identity: away });
    // The Admin turns the links off and the album carries a new code.
    const endedLink = Math.floor((Date.now() + 7_200_000) / 1000) * 1000;
    await a("photos.saveInviteLink", { folderId: folder.id, expiresAt: endedLink });
    await a("photos.endInviteLink", { folderId: folder.id, endsAt: endedLink });
    await a("photos.saveInviteLink", { folderId: folder.id, expiresAt: Date.now() + 3_600_000 });
    await a("photos.turnOffInvite", { folderId: folder.id });
    await a("photos.setHelper", { identity: null });
    await a("photos.dismissWhoLeft", { folderId: folder.id });
    await a("photos.dismissWhoJoined", { folderId: folder.id });

    // The asker reports the Admin's album drive; the Admin sees it in the list and clears it.
    const adminDrive = (await a("photos.status")).driveKey;
    const askerFolder = (await c("photos.folders")).folders[0];
    await c("photos.report", {
      folderId: askerFolder.id,
      about: { driveKey: adminDrive },
      reason: "spam",
      note: "Contract",
    });
    const { flags } = await eventually(
      () => a("photos.flags", { folderId: folder.id }),
      (r: { flags: { id: string }[] }) => r.flags.length === 1,
      "the report on the Admin",
    );
    await a("photos.dismissFlag", { folderId: folder.id, id: flags[0].id });

    // The share-key join is the old protocol: a phone in the album that taps it gets the album
    // it has. After the delete it cannot: the phone still holds the drive with the delete note.
    await w("photos.join", { key: folder.shareKey, name: "From invite" });

    // The Admin's phone keeps everything in the album, on WiFi only.
    await a("photos.setNetwork", { mobileData: true });
    await a("photos.setKeepAll", { folderId: folder.id, isOn: true, mobileData: false });
    await a("photos.downloadFirst", { folderId: folder.id, photoId: photo.id });
    await a("photos.folders");

    // The Admin archives the album and brings it back, then deletes it for everyone.
    await a("photos.archiveAlbum", { folderId: folder.id });
    await a("photos.folders");
    await a("photos.restoreAlbum", { folderId: folder.id });
    await a("photos.deleteAlbum", { folderId: folder.id });
    const { deleted } = await eventually(
      () => c("photos.folders"),
      (r: any) => r.deleted.length === 1,
      "the delete notice on the asker",
    );
    await c("photos.dismissAlbumNotice", { folderId: deleted[0].id });

    const [, own] = await watcher.store.createFolder("Videos");
    const cache = join(watcher.storageDir, "cache");
    mkdirSync(cache, { recursive: true });
    copyFileSync(CLIP, join(cache, "clip.mp4"));
    writeFileSync(join(cache, "clip.jpg"), Buffer.from("ffd8ffe0", "hex"));
    const video = await w("photos.addVideo", {
      path: join(cache, "clip.mp4"),
      poster: join(cache, "clip.jpg"),
      folderId: own?.folder.id,
      jobId: "clip",
      quality: "default",
      name: "Beach.mov",
      sha256: "ab".repeat(32),
      size: 9_000_000,
    });
    const [, other] = await watcher.store.createFolder("Second");
    await w("photos.copyTo", {
      id: video.id,
      fromFolderId: own?.folder.id,
      toFolderId: other?.folder.id,
    });
    const clip = { id: video.id, folderId: own?.folder.id };
    const file = await w("photos.copyOut", { ...clip, batch: "one" });
    await w("photos.saveOut", { batch: "one", names: [file.name] });
    await w("photos.cancelCopyOut", { batch: "two" });
    await w("photos.cancelAddVideo", { jobId: "clip" });

    const [, trip] = await watcher.store.createFolder("Trip", { kind: "originals" });
    await w("photos.addOriginal", {
      path: watcher.stage("beach.jpg", photoOf(1, 1)),
      thumb: watcher.stage("beach-thumb.jpg", gridPicture()),
      name: "Beach.jpg",
      folderId: trip?.folder.id,
    });
    await w("photos.storage");
    await w("photos.clearSpace", { folderId: trip?.folder.id });

    // Every result the web reads was exercised, except the legacy direct enroll and the rest of what Originals albums do.
    const untested = Object.keys(photoResultSchemas).filter((n) => !captured[n]);
    expect(untested).toEqual(["photos.enroll", "photos.setShownFormats"]);

    const pushes = [...admin.changes, ...joiner.changes];
    expect(pushes.length).toBeGreaterThan(0);
    for (const p of pushes) expect(checkPhotoChanged(p), JSON.stringify(p)).toBeNull();

    const fresh = canonicalise({ results: captured, pushes }, new Map()) as {
      results: Captured;
      pushes: unknown[];
    };

    if (process.env.JUSTUS_UPDATE_FIXTURES) {
      // One push per distinct cause is enough for the web replay.
      const byCause = new Map<string, object>();
      // The one with the most fields: which comes last differs per run.
      for (const p of fresh.pushes as { cause: string }[]) {
        const kept = byCause.get(p.cause) ?? {};
        if (Object.keys(p).length >= Object.keys(kept).length) byCause.set(p.cause, p);
      }
      const out = { results: fresh.results, pushes: [...byCause.values()] };
      writeFileSync(FIXTURE, JSON.stringify(out, null, 2) + "\n");
      return;
    }

    const have = shapeOf(JSON.parse(readFileSync(FIXTURE, "utf8")));
    const missing = [...shapeOf(fresh)].filter((line) => {
      return !have.has(line) && !have.has(asStatus(line)) && !isHelperSeen(line);
    });
    expect(
      missing,
      "backend output has fields the web fixture lacks: regenerate with JUSTUS_UPDATE_FIXTURES=1 and check the web consumers",
    ).toEqual([]);
  }, 90_000);
});
