import { describe, expect, it } from "vite-plus/test";
import { err, ok } from "@ekrooh/bare/core";
import { PhotoError } from "../photo-error.ts";
import {
  dismissFlag,
  type FlagDrivePort,
  type FlagRead,
  type FlagsPorts,
  listFlags,
  reportFlag,
} from "./flags.ts";

const ADMIN_KEY = "a".repeat(64);
const MEMBER_KEY = "b".repeat(64);
const ABOUT_KEY = "c".repeat(64);
const NAMES: Record<string, string> = {
  [ADMIN_KEY]: "Ana",
  [MEMBER_KEY]: "Nils",
  [ABOUT_KEY]: "Oscar",
};
const ALBUM_DRIVE_KEYS = [ADMIN_KEY, MEMBER_KEY, ABOUT_KEY];

interface PortsForOptions {
  isAdmin: boolean;
}

/** One album: a fake drive map shared by every phone, and the Admin's dismissed ids. */
function makeAlbum() {
  const drives = new Map<string, string>();
  const dismissed: string[] = [];
  /** Drives whose `/flags.json` cannot be read (timeout or error), not absent. */
  const unreadable = new Set<string>();
  let counter = 0;

  function driveOf(driveKey: string): FlagDrivePort {
    return {
      driveKey,
      name: NAMES[driveKey] ?? "",
      readText: (): Promise<FlagRead> => {
        if (unreadable.has(driveKey)) return Promise.resolve({ kind: "failed" });
        const text = drives.get(driveKey);
        return Promise.resolve(text === undefined ? { kind: "absent" } : { kind: "text", text });
      },
    };
  }

  function otherDrives(self: string): Promise<FlagDrivePort[]> {
    const list: FlagDrivePort[] = [];
    for (const driveKey of ALBUM_DRIVE_KEYS) {
      if (driveKey !== self) list.push(driveOf(driveKey));
    }
    return Promise.resolve(list);
  }

  function portsFor(self: string, options: PortsForOptions): FlagsPorts {
    return {
      own: {
        ...driveOf(self),
        writeText: (text: string) => {
          drives.set(self, text);
          return Promise.resolve();
        },
      },
      members: () => otherDrives(self),
      isAdmin: options.isAdmin,
      dismissed: () => dismissed,
      saveDismissed: (ids: string[]) => {
        dismissed.splice(0, dismissed.length, ...ids);
        return Promise.resolve();
      },
      newId: () => {
        counter += 1;
        return `flag-${counter}`;
      },
      now: () => 1000 + counter,
    };
  }

  return { drives, dismissed, unreadable, portsFor };
}

describe("flags contract", () => {
  it("lists a member's report to the Admin with both names", async () => {
    const album = makeAlbum();
    const reported = await reportFlag(album.portsFor(MEMBER_KEY, { isAdmin: false }), {
      about: { driveKey: ABOUT_KEY, photoId: "photo-9" },
      reason: "spam",
      note: "  looks like an ad  ",
    });
    expect(reported).toEqual(ok({ id: "flag-1" }));

    const listed = await listFlags(album.portsFor(ADMIN_KEY, { isAdmin: true }));
    expect(listed).toEqual(
      ok({
        flags: [
          {
            id: "flag-1",
            from: { driveKey: MEMBER_KEY, name: "Nils" },
            about: { driveKey: ABOUT_KEY, name: "Oscar", photoId: "photo-9" },
            reason: "spam",
            note: "looks like an ad",
            at: 1001,
          },
        ],
      }),
    );
  });

  it("lists a viewer's report to the Admin when the Admin reads that viewer's drive", async () => {
    const VIEWER_KEY = "d".repeat(64);
    const album = makeAlbum();
    const reported = await reportFlag(album.portsFor(VIEWER_KEY, { isAdmin: false }), {
      about: { driveKey: ABOUT_KEY },
      reason: "other",
    });
    expect(reported).toEqual(ok({ id: "flag-1" }));

    const adminPorts = album.portsFor(ADMIN_KEY, { isAdmin: true });
    const viewerDrive: FlagDrivePort = {
      driveKey: VIEWER_KEY,
      name: "Vera",
      readText: (): Promise<FlagRead> => {
        const text = album.drives.get(VIEWER_KEY);
        return Promise.resolve(text === undefined ? { kind: "absent" } : { kind: "text", text });
      },
    };
    const listed = await listFlags({
      ...adminPorts,
      members: async () => [...(await adminPorts.members()), viewerDrive],
    });
    expect(listed).toEqual(
      ok({
        flags: [
          {
            id: "flag-1",
            from: { driveKey: VIEWER_KEY, name: "Vera" },
            about: { driveKey: ABOUT_KEY, name: "Oscar" },
            reason: "other",
            at: 1001,
          },
        ],
      }),
    );
  });

  it("hides a report once the Admin dismisses it", async () => {
    const album = makeAlbum();
    await reportFlag(album.portsFor(MEMBER_KEY, { isAdmin: false }), {
      about: { driveKey: ABOUT_KEY },
      reason: "harassment",
    });
    const admin = album.portsFor(ADMIN_KEY, { isAdmin: true });

    expect(await dismissFlag(admin, { id: "flag-1" })).toEqual(ok({ ok: true }));
    expect(await listFlags(admin)).toEqual(ok({ flags: [] }));
  });

  it("refuses listFlags and dismissFlag for a non-Admin", async () => {
    const album = makeAlbum();
    await reportFlag(album.portsFor(MEMBER_KEY, { isAdmin: false }), {
      about: { driveKey: ABOUT_KEY },
      reason: "other",
    });
    const member = album.portsFor(MEMBER_KEY, { isAdmin: false });

    expect(await listFlags(member)).toEqual(
      err(PhotoError.NOT_CREATOR, "Only the Admin can see reports"),
    );
    expect(await dismissFlag(member, { id: "flag-1" })).toEqual(
      err(PhotoError.NOT_CREATOR, "Only the Admin can dismiss reports"),
    );
    expect(album.dismissed).toEqual([]);
  });

  it("ignores a malformed /flags.json on a member drive and keeps the rest", async () => {
    const album = makeAlbum();
    album.drives.set(MEMBER_KEY, "{ not json");
    await reportFlag(album.portsFor(ADMIN_KEY, { isAdmin: true }), {
      about: { driveKey: ABOUT_KEY },
      reason: "violence",
    });

    const listed = await listFlags(album.portsFor(ADMIN_KEY, { isAdmin: true }));
    expect(listed).toEqual(
      ok({
        flags: [
          {
            id: "flag-1",
            from: { driveKey: ADMIN_KEY, name: "Ana" },
            about: { driveKey: ABOUT_KEY, name: "Oscar" },
            reason: "violence",
            at: 1001,
          },
        ],
      }),
    );
  });

  it("ignores a member file with the wrong version", async () => {
    const album = makeAlbum();
    const wrongVersion = {
      version: 2,
      flags: { x: { about: { driveKey: ABOUT_KEY }, reason: "spam", at: 1 } },
    };
    album.drives.set(MEMBER_KEY, JSON.stringify(wrongVersion));

    expect(await listFlags(album.portsFor(ADMIN_KEY, { isAdmin: true }))).toEqual(
      ok({ flags: [] }),
    );
  });

  it("caps a note at 500 characters", async () => {
    const album = makeAlbum();
    const longNote = "n".repeat(600);
    await reportFlag(album.portsFor(MEMBER_KEY, { isAdmin: false }), {
      about: { driveKey: ABOUT_KEY },
      reason: "other",
      note: longNote,
    });

    const listed = await listFlags(album.portsFor(ADMIN_KEY, { isAdmin: true }));
    expect(listed).toEqual(
      ok({
        flags: [
          {
            id: "flag-1",
            from: { driveKey: MEMBER_KEY, name: "Nils" },
            about: { driveKey: ABOUT_KEY, name: "Oscar" },
            reason: "other",
            note: "n".repeat(500),
            at: 1001,
          },
        ],
      }),
    );
  });

  it("two reports at once both land in the file", async () => {
    const album = makeAlbum();
    const ports = album.portsFor(MEMBER_KEY, { isAdmin: false });
    const [first, second] = await Promise.all([
      reportFlag(ports, { about: { driveKey: ABOUT_KEY }, reason: "spam" }),
      reportFlag(ports, { about: { driveKey: ABOUT_KEY }, reason: "violence" }),
    ]);
    expect(first[0]).toBeNull();
    expect(second[0]).toBeNull();

    const listed = await listFlags(album.portsFor(ADMIN_KEY, { isAdmin: true }));
    expect(listed[0]).toBeNull();
    const ids = (listed[1]?.flags ?? []).map((f) => f.id).sort();
    expect(ids).toEqual(["flag-1", "flag-2"]);
  });

  it("refuses a report when the reporter's file cannot be read, and writes nothing", async () => {
    const album = makeAlbum();
    album.drives.set(MEMBER_KEY, JSON.stringify({ version: 1, flags: {} }));
    album.unreadable.add(MEMBER_KEY);
    const before = album.drives.get(MEMBER_KEY);

    const reported = await reportFlag(album.portsFor(MEMBER_KEY, { isAdmin: false }), {
      about: { driveKey: ABOUT_KEY },
      reason: "spam",
    });

    expect(reported).toEqual(
      err(PhotoError.FLAGS_UNREADABLE, "Could not read the reports file; try again"),
    );
    expect(album.drives.get(MEMBER_KEY)).toBe(before);
  });
});
