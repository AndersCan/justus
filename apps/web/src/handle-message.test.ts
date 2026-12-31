import { describe, it, expect, vi } from "vite-plus/test";
import { photoSpecs } from "@justus/core";
import type { WireMessage } from "@ekrooh/bare/core";
import {
  askAnswer,
  changeCause,
  deletedOf,
  droppedOf,
  handleMessage,
  roleChangeOf,
} from "./handle-message";
import { ownComputersActor } from "./machines/own-computer/own-computers";
import { computersRead } from "./machines/own-computer/own-computers-machine";
import { deletedNote } from "./views/deleted-note";
import { droppedToast } from "./views/dropped-toast";
import { roleToast } from "./views/role-toast";
import { friendOffer } from "./machines/sharing/friend-offer";
import { join } from "./machines/sharing/join-request";
import { requestsActor } from "./machines/requests-machine";
import { gallery } from "./machines/gallery-machine";
import { folders, foldersActor } from "./machines/folders-machine";
import { sync, syncActor } from "./machines/sync-machine";
import { downloadProgressActor, shownProgress } from "./machines/download-progress-machine";
import { downloadSpeedActor, shownSpeed } from "./machines/download-speed-machine";

const push = (args: unknown) =>
  ({
    header: {
      type: "DISPATCH",
      pluginId: photoSpecs.changed.pluginId,
      event: photoSpecs.changed.name,
      args,
    },
  }) as unknown as WireMessage;

describe("handleMessage", () => {
  it.each([
    { what: "with a home computer", helper: { identity: "c" }, times: 1 },
    { what: "with none", helper: undefined, times: 0 },
  ])("a presence push reads the albums again $what: $times", ({ helper, times }) => {
    const shown = vi
      .spyOn(foldersActor, "snapshot")
      .mockReturnValue({ context: { folders: [], archived: [{ id: "f", helper }] } } as never);
    const read = vi.spyOn(folders, "refresh").mockImplementation(() => {});
    const status = vi.spyOn(sync, "refresh").mockImplementation(() => {});
    handleMessage(push({ cause: "presence", folderId: "f" }));
    expect(status).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(times);
    for (const spy of [shown, read, status]) spy.mockRestore();
  });

  it("an approval reads the join requests again, also while the album page shows it already", () => {
    function seePending(pending: boolean) {
      sync.statusSeen({ folder: { id: "f", pending }, members: [] } as never);
    }
    const status = vi.spyOn(sync, "refresh").mockImplementation(() => {});
    const albums = vi.spyOn(folders, "refresh").mockImplementation(() => {});
    const asks = vi.spyOn(requestsActor, "send").mockImplementation(() => {});
    seePending(true);
    seePending(false);
    expect(asks).not.toHaveBeenCalled();
    // What the backend sends once this phone is in the album's lists.
    handleMessage(push({ cause: "enroll", folderId: "f", memberKey: "k" }));
    expect(asks.mock.calls.map(([event]) => event.type)).toEqual(["REFRESH"]);
    for (const spy of [status, albums, asks]) spy.mockRestore();
  });

  it("passes the Admin's accepted answer to the friend invite and the join request", () => {
    const offer = vi.spyOn(friendOffer, "askAnswered").mockImplementation(() => {});
    const request = vi.spyOn(join, "requestAnswered").mockImplementation(() => {});
    handleMessage(push({ cause: "ask", code: "c", answer: "accepted", folderId: "f" }));
    expect(offer).toHaveBeenCalledWith("c", "accepted", "f");
    expect(request).toHaveBeenCalledWith({ code: "c", answer: "accepted", folderId: "f" });
    offer.mockRestore();
    request.mockRestore();
  });

  it("passes a declined answer to the join request and the friend invite", () => {
    const offer = vi.spyOn(friendOffer, "askAnswered").mockImplementation(() => {});
    const request = vi.spyOn(join, "requestAnswered").mockImplementation(() => {});
    handleMessage(push({ cause: "ask", code: "c", answer: "declined" }));
    expect(request).toHaveBeenCalledWith({ code: "c", answer: "declined" });
    expect(offer).toHaveBeenCalledWith("c", "declined");
    offer.mockRestore();
    request.mockRestore();
  });

  it("passes a link-off answer to the join request and not the friend invite", () => {
    const offer = vi.spyOn(friendOffer, "askAnswered").mockImplementation(() => {});
    const request = vi.spyOn(join, "requestAnswered").mockImplementation(() => {});
    handleMessage(push({ cause: "ask", code: "c", answer: "linkOff", why: "replaced" }));
    expect(request).toHaveBeenCalledWith({ code: "c", answer: "linkOff", why: "replaced" });
    expect(offer).not.toHaveBeenCalled();
    offer.mockRestore();
    request.mockRestore();
  });

  it("does not answer an invite for a push without an answer", () => {
    const offer = vi.spyOn(friendOffer, "askAnswered").mockImplementation(() => {});
    handleMessage(push({ cause: "add" }));
    expect(offer).not.toHaveBeenCalled();
    offer.mockRestore();
  });
});

describe("handleMessage holders", () => {
  it("a holders push reloads the gallery and the status, and not the albums", () => {
    const load = vi.spyOn(gallery, "load").mockImplementation(() => {});
    const status = vi.spyOn(sync, "refresh").mockImplementation(() => {});
    const refresh = vi.spyOn(folders, "refresh").mockImplementation(() => {});
    handleMessage(push({ cause: "holders" }));
    expect(load).toHaveBeenCalledTimes(1);
    expect(status).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
    load.mockRestore();
    status.mockRestore();
    refresh.mockRestore();
  });
});

describe("changeCause", () => {
  it("reads the cause from a dispatch header", () => {
    expect(changeCause({ args: { cause: "presence" } })).toBe("presence");
  });

  it("ignores headers without one", () => {
    expect(changeCause({})).toBeUndefined();
    expect(changeCause({ args: { cause: 3 } })).toBeUndefined();
  });
});

describe("askAnswer", () => {
  it("reads an accepted answer with its album", () => {
    expect(askAnswer({ cause: "ask", code: "c", answer: "accepted", folderId: "f" })).toEqual({
      code: "c",
      answer: "accepted",
      folderId: "f",
    });
  });
  it("reads a declined answer without a folder", () => {
    expect(askAnswer({ cause: "ask", code: "c", answer: "declined" })).toEqual({
      code: "c",
      answer: "declined",
    });
  });
  it("reads a link-off answer without a reason", () => {
    expect(askAnswer({ cause: "ask", code: "c", answer: "linkOff" })).toEqual({
      code: "c",
      answer: "linkOff",
      why: undefined,
    });
  });
  it.each(["expired", "turnedOff", "replaced", "albumDeleted"])(
    "keeps the link-off reason %s",
    (why) => {
      expect(askAnswer({ cause: "ask", code: "c", answer: "linkOff", why })).toEqual({
        code: "c",
        answer: "linkOff",
        why,
      });
    },
  );
  it.each(["removed", 3, null])("drops the unknown link-off reason %s", (why) => {
    expect(askAnswer({ cause: "ask", code: "c", answer: "linkOff", why })).toEqual({
      code: "c",
      answer: "linkOff",
      why: undefined,
    });
  });
  it("reads a reason only on a link-off answer", () => {
    expect(askAnswer({ cause: "ask", code: "c", answer: "declined", why: "replaced" })).toEqual({
      code: "c",
      answer: "declined",
    });
  });
  it.each([
    undefined,
    { cause: "add", code: "c", answer: "accepted" },
    { cause: "ask", answer: "accepted" },
    { cause: "ask", code: "c" },
    { cause: "ask", code: "c", answer: "maybe" },
  ])("ignores %j", (args) => {
    expect(askAnswer(args)).toBeUndefined();
  });
});

describe("handleMessage role", () => {
  const role = { from: "member", to: "reader", albumName: "Summer", adminName: "Anna" };

  it("a role push tells the role toast", () => {
    const spy = vi.spyOn(roleToast, "changed").mockImplementation(() => {});
    handleMessage(push({ cause: "role", folderId: "f1", role }));
    expect(spy).toHaveBeenCalledWith({ ...role, folderId: "f1" });
    spy.mockRestore();
  });

  it("other pushes do not", () => {
    const spy = vi.spyOn(roleToast, "changed").mockImplementation(() => {});
    handleMessage(push({ cause: "enroll", folderId: "f1" }));
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("roleChangeOf needs a folder id and a role object", () => {
    expect(roleChangeOf({ cause: "role", folderId: "f1", role })).toEqual({
      ...role,
      folderId: "f1",
    });
    expect(roleChangeOf({ cause: "role", role })).toBeUndefined();
    expect(roleChangeOf({ cause: "role", folderId: "f1" })).toBeUndefined();
    expect(roleChangeOf({ cause: "role", folderId: "f1", role: null })).toBeUndefined();
    expect(roleChangeOf({ cause: "add", folderId: "f1", role })).toBeUndefined();
    expect(roleChangeOf(undefined)).toBeUndefined();
  });
});

describe("handleMessage deleted", () => {
  it("a person's computer says nothing: their phone does", () => {
    const owner = { identity: "0a", name: "Anna", isShutOut: false };
    const mac = { isComputer: true, computers: [], owner };
    ownComputersActor.send(computersRead.create({ summary: mac }));
    const notes = vi.spyOn(deletedNote, "add").mockImplementation(() => {});
    const photos = [{ name: "a.png", adderName: "Anna", mine: false }];
    handleMessage(
      push({ cause: "deleted", folderId: "f1", deleted: { albumName: "Trip", photos } }),
    );
    expect(notes).not.toHaveBeenCalled();
    ownComputersActor.send(computersRead.create({ summary: { isComputer: false, computers: [] } }));
    notes.mockRestore();
  });

  const deleted = {
    albumName: "Trip",
    photos: [{ name: "a.png", adderName: "Anna", mine: false, deletedBy: "Anna" }],
  };

  it("a deleted push tells the note and reloads nothing", () => {
    const spy = vi.spyOn(deletedNote, "add").mockImplementation(() => {});
    const load = vi.spyOn(gallery, "load").mockImplementation(() => {});
    handleMessage(push({ cause: "deleted", folderId: "f1", deleted }));
    expect(spy).toHaveBeenCalledWith({ ...deleted, folderId: "f1" });
    expect(load).not.toHaveBeenCalled();
    spy.mockRestore();
    load.mockRestore();
  });

  it("deletedOf needs a folder id and a deleted object", () => {
    expect(deletedOf({ cause: "deleted", deleted })).toBeUndefined();
    expect(deletedOf({ cause: "deleted", folderId: "f1" })).toBeUndefined();
    expect(deletedOf({ cause: "enroll", folderId: "f1", deleted })).toBeUndefined();
    expect(deletedOf({ cause: "deleted", folderId: "f1", deleted: null })).toBeUndefined();
  });
});

describe("handleMessage dropped", () => {
  const dropped = { people: [{ key: "k1", name: "Ben" }] };

  it("a dropped push tells the toast and re-reads the status", () => {
    const spy = vi.spyOn(droppedToast, "show").mockImplementation(() => {});
    const load = vi.spyOn(gallery, "load").mockImplementation(() => {});
    const refresh = vi.spyOn(sync, "refresh").mockImplementation(() => {});
    handleMessage(push({ cause: "dropped", folderId: "f1", dropped }));
    expect(spy).toHaveBeenCalledWith({ folderId: "f1", people: dropped.people });
    expect(load).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it("other pushes do not", () => {
    const spy = vi.spyOn(droppedToast, "show").mockImplementation(() => {});
    handleMessage(push({ cause: "enroll", folderId: "f1" }));
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("droppedOf needs the dropped cause and a people list", () => {
    expect(droppedOf({ cause: "dropped", folderId: "f1", dropped })).toEqual({
      folderId: "f1",
      people: dropped.people,
    });
    expect(droppedOf({ cause: "deleted", dropped })).toBeUndefined();
    expect(droppedOf({ cause: "dropped", folderId: "f1" })).toBeUndefined();
    expect(droppedOf({ cause: "dropped", dropped })).toBeUndefined();
    expect(droppedOf({ cause: "dropped", folderId: "f1", dropped: null })).toBeUndefined();
  });
});

describe("handleMessage speed", () => {
  const speedPush = (args: unknown) =>
    ({
      header: {
        type: "DISPATCH",
        pluginId: photoSpecs.speed.pluginId,
        event: photoSpecs.speed.name,
        args,
      },
    }) as unknown as WireMessage;
  const live = { folderId: "f1", bytesPerSecond: 500, isDone: false };
  const shownAlbum = (id: string) =>
    vi.spyOn(syncActor, "snapshot").mockReturnValue({
      context: { status: { folder: { id } } },
    } as unknown as ReturnType<typeof syncActor.snapshot>);

  it("routes a speed for the shown album to the download speed machine", () => {
    const album = shownAlbum("f1");
    const gallerySpy = vi.spyOn(gallery, "load").mockImplementation(() => {});
    const syncSpy = vi.spyOn(sync, "refresh").mockImplementation(() => {});
    // Earlier tests leave their spies in place, with their calls.
    gallerySpy.mockClear();
    syncSpy.mockClear();
    handleMessage(speedPush(live));
    expect(shownSpeed(downloadSpeedActor.snapshot())?.bytesPerSecond).toBe(500);
    expect(gallerySpy).not.toHaveBeenCalled();
    expect(syncSpy).not.toHaveBeenCalled();
    album.mockRestore();
    gallerySpy.mockRestore();
    syncSpy.mockRestore();
  });

  it("refuses a malformed speed", () => {
    const album = shownAlbum("f1");
    const seen = vi.spyOn(downloadSpeedActor, "send");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    handleMessage(speedPush({ folderId: "f1" }));
    expect(seen).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalled();
    album.mockRestore();
    seen.mockRestore();
    error.mockRestore();
  });

  it("ignores a speed for another album", () => {
    const album = shownAlbum("f2");
    const seen = vi.spyOn(downloadSpeedActor, "send");
    handleMessage(speedPush(live));
    expect(seen).not.toHaveBeenCalled();
    album.mockRestore();
    seen.mockRestore();
  });

  it("routes how far a file is for the shown album, and nothing else", () => {
    const album = shownAlbum("f1");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const progress = { folderId: "f1", photoId: "p", bytesHere: 1, bytes: 4, next: [] };
    const push = (args: unknown) =>
      handleMessage({
        header: { type: "DISPATCH", pluginId: "justus.photos", event: "photos.progress", args },
      } as unknown as WireMessage);
    push({ ...progress, folderId: "f2" });
    push({ ...progress, bytes: "4" });
    expect(shownProgress(downloadProgressActor.snapshot())).toBeUndefined();
    expect(error).toHaveBeenCalledOnce();
    push(progress);
    expect(shownProgress(downloadProgressActor.snapshot())).toEqual(progress);
    album.mockRestore();
    error.mockRestore();
  });
});
