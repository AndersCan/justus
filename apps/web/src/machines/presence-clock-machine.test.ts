import { VirtualClock } from "@mantaq/core";
import type { FolderSummary, Photo, SyncStatus } from "@justus/core";
import { describe, expect, test, vi } from "vite-plus/test";
import { PRESENCE_TICK_MS } from "../utils/presence";
import { CONNECTING_FOR_MS, connectionGivenUp, givenUpHolds } from "../utils/reach-hint";
import { membersChanged, presenceClockMachine, wirePresenceClock } from "./presence-clock-machine";
import { foldersMachine } from "./folders-machine";
import { galleryMachine } from "./gallery-machine";
import { statusSeen, syncMachine } from "./sync-machine";

const away = membersChanged.create({ someoneNotConnected: true });
const back = membersChanged.create({ someoneNotConnected: false });

test("someone away starts the clock and it moves on every 15 s", () => {
  const clock = VirtualClock();
  const actor = presenceClockMachine.create({ clock });
  expect(actor.snapshot().path[0]).toBe("everyoneConnected");
  actor.send(away);
  expect(actor.snapshot().path[0]).toBe("someoneNotConnected");
  clock.advance(PRESENCE_TICK_MS);
  expect(actor.snapshot().context.now).toBe(15_000);
  clock.advance(PRESENCE_TICK_MS);
  expect(actor.snapshot().context.now).toBe(30_000);
});

test("a second away status does not restart the interval", () => {
  const clock = VirtualClock();
  const actor = presenceClockMachine.create({ clock });
  actor.send(away);
  clock.advance(10_000);
  actor.send(away);
  clock.advance(5_000);
  expect(actor.snapshot().context.now).toBe(15_000);
  clock.advance(15_000);
  expect(actor.snapshot().context.now).toBe(30_000);
});

test("everyone back stops the ticks", () => {
  const clock = VirtualClock();
  const actor = presenceClockMachine.create({ clock });
  actor.send(away);
  clock.advance(20_000);
  actor.send(back);
  expect(actor.snapshot().path[0]).toBe("everyoneConnected");
  expect(actor.snapshot().context.now).toBe(20_000);
  expect(clock.hasPending()).toBe(false);
});

test("an all-connected status changes nothing", () => {
  const clock = VirtualClock();
  const actor = presenceClockMachine.create({ clock });
  clock.advance(5_000);
  actor.send(back);
  expect(actor.snapshot().path[0]).toBe("everyoneConnected");
  expect(clock.hasPending()).toBe(false);
});

test("the first away status stamps now, so a friend who just left is still inside the 30 s", () => {
  const clock = VirtualClock();
  const actor = presenceClockMachine.create({ clock });
  clock.advance(600_000);
  actor.send(away);
  expect(actor.snapshot().context.now).toBe(600_000);
});

describe("since when nobody can be reached", () => {
  function setup() {
    const clock = VirtualClock();
    const actor = presenceClockMachine.create({ clock });
    function cannotReach() {
      actor.send(membersChanged.create({ someoneNotConnected: true, unreachable: true }));
    }
    return { clock, actor, cannotReach };
  }

  test("connecting lasts 15 seconds, and the give-up holds from 30", () => {
    const { clock, actor, cannotReach } = setup();
    cannotReach();
    clock.advance(CONNECTING_FOR_MS - 1);
    expect(connectionGivenUp(actor.snapshot().context)).toBe(false);
    clock.advance(1);
    expect([
      connectionGivenUp(actor.snapshot().context),
      givenUpHolds(actor.snapshot().context),
    ]).toEqual([true, false]);
    clock.advance(PRESENCE_TICK_MS);
    expect(givenUpHolds(actor.snapshot().context)).toBe(true);
  });

  test("the same news again does not restart the count", () => {
    const { clock, actor, cannotReach } = setup();
    for (let passed = 0; passed < 30_000; passed += 5_000) {
      cannotReach();
      clock.advance(5_000);
    }
    cannotReach();
    expect(givenUpHolds(actor.snapshot().context)).toBe(true);
  });

  test("reaching somebody clears the give-up, and the next time counts afresh", () => {
    const { clock, actor, cannotReach } = setup();
    cannotReach();
    clock.advance(30_000);
    actor.send(away);
    expect(givenUpHolds(actor.snapshot().context)).toBe(false);
    clock.advance(30_000);
    expect(givenUpHolds(actor.snapshot().context)).toBe(false);
    cannotReach();
    expect(givenUpHolds(actor.snapshot().context)).toBe(false);
  });

  test("when the clock runs already for someone else, the give-up holds at the next tick", () => {
    const { clock, actor, cannotReach } = setup();
    actor.send(away);
    clock.advance(1_000);
    cannotReach();
    clock.advance(44_000);
    expect(givenUpHolds(actor.snapshot().context)).toBe(true);
  });
});

describe("wirePresenceClock", () => {
  const status = (others: boolean[]) =>
    ({
      members: [
        { key: "me", name: "Ada", admin: true, connected: false },
        ...others.map((connected, i) => ({ key: `k${i}`, name: `F${i}`, admin: false, connected })),
      ],
    }) as SyncStatus;

  const photoWaiting = (connected: boolean) =>
    ({
      id: "p",
      holders: { kind: "inAlbum", waiting: [{ key: "b", name: "Ben", connected }] },
    }) as unknown as Photo;
  const helped = (connected: boolean) =>
    ({
      id: "f",
      name: "Trip",
      role: "creator",
      helper: { identity: "c", state: "ready", answersOnTheWay: 0, connected },
    }) as unknown as FolderSummary;
  const loadedAlbums = (lists: { folders: FolderSummary[]; archived: FolderSummary[] }) =>
    ({
      type: "ALBUMS_LOADED",
      payload: { ...lists, asks: [], offers: [], activeId: null },
    }) as never;
  const listed = (photos: Photo[]) => ({ type: "PHOTOS_LOADED", payload: { photos } }) as never;

  function wired(first: SyncStatus | null) {
    const clock = VirtualClock();
    const sync = syncMachine.create({
      clock,
      gateway: { status: async () => [null, null] } as never,
    });
    if (first !== null) sync.send(statusSeen.create({ status: first }));
    const actor = presenceClockMachine.create({ clock });
    const gallery = galleryMachine.create({
      gateway: { list: () => new Promise(() => {}) } as never,
    });
    const folders = foldersMachine.create({
      gateway: { folders: () => new Promise(() => {}) } as never,
    });
    wirePresenceClock(actor, { sync, gallery, folders });
    gallery.send({ type: "LOAD" } as never);
    folders.send({ type: "REFRESH" } as never);
    return { sync, actor, gallery, folders };
  }

  test("a friend not connected starts the clock", () => {
    expect(wired(status([true, false])).actor.state.name).toBe("someoneNotConnected");
  });

  test("everyone else connected keeps it still, even when the own row reads not connected", () => {
    expect(wired(status([true, true])).actor.state.name).toBe("everyoneConnected");
  });

  test("nobody else connected is news of who cannot be reached, one connected is not", () => {
    const { sync, actor, gallery } = wired(status([false, false]));
    expect(actor.snapshot().context.unreached).toEqual({ since: 0 });
    gallery.inject(listed([photoWaiting(false)]));
    expect(actor.snapshot().context.unreached).toEqual({ since: 0 });
    sync.send(statusSeen.create({ status: status([true, false]) }));
    expect(actor.snapshot().context.unreached).toBeUndefined();
  });

  test("no status yet keeps it still", () => {
    expect(wired(null).actor.state.name).toBe("everyoneConnected");
  });

  test("a new status with everyone back stops it", () => {
    const { sync, actor } = wired(status([false]));
    sync.send(statusSeen.create({ status: status([true]) }));
    expect(actor.state.name).toBe("everyoneConnected");
  });

  test("a listed photo waiting for a phone that is not connected starts it", () => {
    const { gallery, actor } = wired(status([true]));
    expect(actor.state.name).toBe("everyoneConnected");
    gallery.inject(listed([photoWaiting(false)]));
    expect(actor.state.name).toBe("someoneNotConnected");
  });

  test.each([
    { where: "a shown album", folders: [helped(false)], archived: [] },
    { where: "an archived album", folders: [], archived: [helped(false)] },
  ])("a home computer that is not connected starts it: $where", ({ folders, archived }) => {
    const { folders: albums, actor } = wired(status([true]));
    expect(actor.state.name).toBe("everyoneConnected");
    albums.inject(loadedAlbums({ folders, archived }));
    expect(actor.state.name).toBe("someoneNotConnected");
  });

  test("a home computer that is back stops it", () => {
    const { folders: albums, actor } = wired(status([true]));
    albums.inject(loadedAlbums({ folders: [helped(false)], archived: [] }));
    albums.send({ type: "REFRESH" } as never);
    albums.inject(loadedAlbums({ folders: [helped(true)], archived: [] }));
    expect(actor.state.name).toBe("everyoneConnected");
  });

  test("a list where that friend is connected stops it", () => {
    const { gallery, actor } = wired(status([true]));
    gallery.inject(listed([photoWaiting(false)]));
    gallery.send({ type: "LOAD" } as never);
    gallery.inject(listed([photoWaiting(true)]));
    expect(actor.state.name).toBe("everyoneConnected");
  });

  test("photos with unknown or removed holders are passed over, not fatal", () => {
    const { gallery, actor } = wired(status([true]));
    const bare = { id: "q" } as unknown as Photo;
    const removed = { id: "r", holders: { kind: "removed", here: true } } as unknown as Photo;
    gallery.inject(listed([bare, removed]));
    expect(actor.state.name).toBe("everyoneConnected");
    gallery.send({ type: "LOAD" } as never);
    gallery.inject(listed([bare, removed, photoWaiting(false)]));
    expect(actor.state.name).toBe("someoneNotConnected");
  });

  test("the same status and list again send nothing", () => {
    const { gallery, actor, sync } = wired(status([true]));
    const send = vi.spyOn(actor, "send");
    sync.send(statusSeen.create({ status: sync.snapshot().context.status as SyncStatus }));
    expect(send).toHaveBeenCalledTimes(0);
    gallery.send({ type: "LOAD" } as never);
    expect(send).toHaveBeenCalledTimes(0);
  });
});
