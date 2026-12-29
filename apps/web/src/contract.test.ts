/**
 * Web side of the backend -> web contract. The fixture is REAL backend output,
 * captured by `apps/backend/test/contract.e2e.test.ts` (which fails when
 * the backend's shape outgrows it). Here the web consumers run on it: the
 * guard, the push router and the machines that read each result.
 */
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import type { WireMessage } from "@ekrooh/bare/core";
import fixture from "../../../packages/core/fixtures/backend-payloads.json";
import { guardPush, guardResult } from "./contract-guard";
import { handleMessage } from "./handle-message";
import { gateway } from "./gateway";
import { folders, foldersActor } from "./machines/folders-machine";
import { gallery, galleryActor } from "./machines/gallery-machine";
import { requests, requestsActor } from "./machines/requests-machine";
import { sync, syncActor } from "./machines/sync-machine";
import { deletedNote } from "./views/deleted-note";
import { roleToast } from "./views/role-toast";

const foldersNow = () => foldersActor.snapshot().context;
const syncNow = () => syncActor.snapshot().context;
const requestsNow = () => requestsActor.snapshot().context;
const photosNow = () => galleryActor.snapshot().context.photos;

const mock = gateway as any;

vi.mock("./gateway", () => ({
  gateway: {
    list: vi.fn(),
    status: vi.fn(),
    folders: vi.fn(),
    requests: vi.fn(),
    enroll: vi.fn(),
    createFolder: vi.fn(),
    setActive: vi.fn(),
    setName: vi.fn(),
    pictures: () => Promise.resolve([null, { people: [] }]),
    computers: { read: () => Promise.resolve([null, { computers: [] }]) },
    newPhone: { read: () => Promise.resolve([null, {}]) },
    respond: vi.fn(),
    turnOffInvite: vi.fn(),
    remove: vi.fn(),
    add: vi.fn(),
    upload: vi.fn(),
    removeMember: vi.fn(),
    media: { pickMedia: vi.fn(), capture: vi.fn() },
    lock: { status: vi.fn(), setEnabled: vi.fn() },
    logs: { view: vi.fn(), clear: vi.fn() },
  },
}));

const results = fixture.results as Record<string, any[]>;
const withData = (name: string) => results[name].find((r) => JSON.stringify(r).length > 40);

beforeEach(() => vi.restoreAllMocks());

describe("backend fixture through the web guard", () => {
  test.each(Object.entries(results))("%s results pass", (name, samples) => {
    expect(samples.length).toBeGreaterThan(0);
    for (const sample of samples) {
      const out = guardResult({ pluginId: "justus.photos", event: name }, [null, sample]);
      expect(out[0], name).toBeNull();
    }
  });

  test("pushes pass", () => {
    expect(fixture.pushes.length).toBeGreaterThan(0);
    for (const p of fixture.pushes) expect(guardPush(p)).toBe(true);
  });

  test("a drifted result names the field and fails the invoke", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const bad = structuredClone(results["photos.status"][0]);
    bad.folder.members = "2";
    const out = guardResult({ pluginId: "justus.photos", event: "photos.status" }, [null, bad]);
    expect(out[0]?.message).toContain("result.folder.members: expected number, got string");
    expect(error).toHaveBeenCalledOnce();
  });

  test("a drifted push is reported and not acted on", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const load = vi.spyOn(gallery, "load").mockImplementation(() => {});
    handleMessage({
      header: {
        type: "DISPATCH",
        pluginId: "justus.photos",
        event: "photos.changed",
        args: { cause: "rename" },
      },
    } as unknown as WireMessage);
    expect(error.mock.calls[0][0]).toContain("args.cause");
    expect(load).not.toHaveBeenCalled();
  });
});

describe("machines on real backend payloads", () => {
  test("every push refreshes the actors without a contract error", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const load = vi.spyOn(gallery, "load").mockImplementation(() => {});
    const refresh = vi.spyOn(sync, "refresh").mockImplementation(() => {});
    vi.spyOn(folders, "refresh").mockImplementation(() => {});
    vi.spyOn(requests, "refresh").mockImplementation(() => {});
    const noteShown = vi.spyOn(deletedNote, "add").mockImplementation(() => {});
    const roleShown = vi.spyOn(roleToast, "changed").mockImplementation(() => {});
    for (const args of fixture.pushes) {
      handleMessage({
        header: { type: "DISPATCH", pluginId: "justus.photos", event: "photos.changed", args },
      } as unknown as WireMessage);
    }
    expect(error).not.toHaveBeenCalled();
    expect(roleShown).toHaveBeenCalledTimes(
      fixture.pushes.filter((p) => p.cause === "role").length,
    );
    expect(noteShown).toHaveBeenCalledTimes(
      fixture.pushes.filter((p) => p.cause === "deleted").length,
    );
    // These do not refresh sync; only the rest but presence reload the gallery, and so does one about an original.
    const quiet = ["deleted", "original", "pictures", "computers"];
    const noReload = ["presence", "deleted", "pictures", "computers"];
    const besides = (causes: string[]) => fixture.pushes.filter((p) => !causes.includes(p.cause));
    expect(refresh).toHaveBeenCalledTimes(besides(quiet).length);
    expect(load).toHaveBeenCalledTimes(besides(noReload).length);
  });

  test("folders: a fresh device (empty active id) and a populated one", async () => {
    mock.folders.mockResolvedValue([null, results["photos.folders"][0]]);
    folders.refresh();
    await vi.waitFor(() => expect(folders.state(), foldersNow().error ?? "").toBe("showingAlbums"));
    expect(foldersNow().folders).toEqual([]);

    const populated = withData("photos.folders");
    mock.folders.mockResolvedValue([null, populated]);
    folders.refresh();
    await vi.waitFor(() => expect(foldersNow().folders.length).toBe(populated.folders.length));
    expect(foldersNow().activeId).toBe(populated.activeFolderId);
  });

  test("sync: status lands in the view model", async () => {
    const status = results["photos.status"][0];
    mock.status.mockResolvedValue([null, status]);
    sync.refresh();
    await vi.waitFor(() => expect(sync.state()).toBe("showingAlbum"));
    expect(syncNow().status?.folder.id).toBe(status.folder.id);
    expect(syncNow().status?.members.length).toBe(status.members.length);
  });

  test("requests: the Admin's inbox lists the real join request", async () => {
    const inbox = withData("photos.requests");
    mock.requests.mockResolvedValue([null, inbox]);
    requests.refresh();
    await vi.waitFor(() => expect(requests.state()).toBe("showingRequests"));
    expect(requestsNow().requests.map((r) => r.requesterKey)).toEqual(
      inbox.requests.map((r: any) => r.requesterKey),
    );
  });

  test("gallery: real photos load, each with the fields the views branch on", async () => {
    const listed = withData("photos.list");
    mock.list.mockResolvedValue([null, listed]);
    mock.status.mockResolvedValue([null, results["photos.status"][0]]);
    gallery.load();
    await vi.waitFor(() => expect(gallery.state()).not.toBe("booting"));
    await vi.waitFor(() => expect(photosNow().length).toBe(listed.photos.length));
    for (const p of photosNow()) {
      expect(p.url).toMatch(/^https?:\/\//);
      expect(p.member.key).toBeTruthy();
      expect(typeof p.mine).toBe("boolean");
    }
  });
});
