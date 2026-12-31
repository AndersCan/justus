// @vitest-environment happy-dom
import type { Friend, Peer } from "@justus/core";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { copy } from "../../copy/copy";

interface ConfirmCall {
  title: string;
  tone?: string;
}

interface Person {
  identity: string;
  name: string;
}

/** What the fake gateway answers, and what it was asked. Handwritten: no mock library. */
const world = vi.hoisted(() => {
  const answerNothing = (): Promise<unknown> => Promise.resolve([undefined, {}]);
  return {
    friends: [] as Person[],
    blocked: [] as Person[],
    albums: [] as unknown[],
    peers: [] as unknown[],
    report: (): Promise<unknown> =>
      Promise.resolve([undefined, { now: 0, isOnline: true, known: [], answered: [], peers: [] }]),
    met: answerNothing,
    removeMember: answerNothing,
    confirmAction: true,
    checkbox: { ok: true, checked: true },
    calls: {
      listed: 0,
      met: 0,
      removed: [] as string[],
      removedFromAlbum: [] as string[],
      confirms: [] as ConfirmCall[],
    },
  };
});

vi.mock("../../gateway", () => ({
  gateway: {
    friends: {
      list: () => {
        world.calls.listed += 1;
        return Promise.resolve([undefined, { friends: world.friends }]);
      },
      met: () => {
        world.calls.met += 1;
        return world.met();
      },
      words: () =>
        Promise.resolve([
          undefined,
          { words: { theirs: "early steel produce", yours: "maple river" } },
        ]),
      remove: (identity: string) => {
        world.calls.removed.push(identity);
        return Promise.resolve([undefined, { removed: true }]);
      },
      add: () => Promise.resolve([undefined, {}]),
    },
    peers: {
      report: () => world.report(),
    },
    blocks: {
      list: () => Promise.resolve([undefined, { blocked: world.blocked }]),
      add: () => Promise.resolve([undefined, {}]),
      remove: () => Promise.resolve([undefined, {}]),
    },
    folders: () => Promise.resolve([undefined, { folders: world.albums, archived: [] }]),
    removeMember: (albumId: string) => {
      world.calls.removedFromAlbum.push(albumId);
      return world.removeMember();
    },
  },
}));
vi.mock("../confirm", () => ({
  confirmAction: (options: ConfirmCall) => {
    world.calls.confirms.push(options);
    return Promise.resolve(world.confirmAction);
  },
  confirmWithCheckbox: (options: ConfirmCall) => {
    world.calls.confirms.push(options);
    return Promise.resolve(world.checkbox);
  },
}));

const BEN = "b".repeat(64);
const SAM = "a".repeat(64);
const CAL = "c".repeat(64);

const hosts: HTMLElement[] = [];

interface Setup {
  friends?: Friend[];
  peers?: Peer[];
  blocked?: Person[];
  albums?: unknown[];
  opened?: boolean;
}

interface PeerOptions {
  name: string;
}

function peerOf(id: string, options: PeerOptions): Peer {
  return { id, name: options.name, albums: [], link: { state: "connected" } };
}

interface SelectOptions {
  selector: string;
}

function must<T extends Element>(root: ParentNode, options: SelectOptions): T {
  const found = root.querySelector<T>(options.selector);
  if (found === null) throw new Error(`no element for ${options.selector}`);
  return found;
}

/** Waits until the element is drawn, then returns it. */
async function settle<T extends Element>(root: ParentNode, options: SelectOptions): Promise<T> {
  await vi.waitFor(() => must(root, options));
  return must<T>(root, options);
}

function tap(root: ParentNode, options: SelectOptions): void {
  must<HTMLElement>(root, options).click();
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** Sets the data the page reads, then loads the page fresh: its actors read the gateway when they are made. */
async function load(setup: Setup = {}) {
  const { friends = [], peers = [], blocked = [], albums = [], opened = true } = setup;
  world.friends = friends.map(({ identity, name }) => ({ identity, name }));
  world.blocked = blocked;
  world.albums = albums;
  world.peers = peers;

  vi.resetModules();
  const { render, html } = await import("lit-html");
  const view = await import("../peers/peers-view");
  const peersMachine = await import("../../machines/peers/peers-machine");
  const { peersActor } = await import("../../machines/peers/peers");
  const host = document.createElement("div");
  document.body.append(host);
  hosts.push(host);
  render(html`${view.peersView()}${view.peerSheet()}`, host);
  if (opened) peersActor.send(peersMachine.pageOpened.create());
  return { host };
}

beforeEach(() => {
  world.friends = [];
  world.blocked = [];
  world.albums = [];
  world.peers = [];
  world.report = () =>
    Promise.resolve([
      undefined,
      { now: 0, isOnline: true, known: [], answered: [], peers: world.peers },
    ]);
  world.met = () => Promise.resolve([undefined, { identities: [] }]);
  world.removeMember = () => Promise.resolve([undefined, {}]);
  world.confirmAction = true;
  world.checkbox = { ok: true, checked: true };
  world.calls = { listed: 0, met: 0, removed: [], removedFromAlbum: [], confirms: [] };
});

afterEach(() => {
  for (const host of hosts.splice(0)) host.remove();
});

describe("Peers page: friends beside the peers", () => {
  test("a friend who is also a peer has one row only, the peer's, with their status", async () => {
    const { host } = await load({
      friends: [{ identity: BEN, name: "Ben" }],
      peers: [peerOf(BEN, { name: "Ben" })],
    });
    const row = await settle(host, { selector: `li[data-peer="${BEN}"]` });
    expect(host.querySelectorAll(`li[data-peer="${BEN}"]`)).toHaveLength(1);
    expect(host.querySelectorAll(`li[data-friend="${BEN}"]`)).toHaveLength(0);
    expect(row.textContent).toContain(copy("peers.connected"));
  });

  test("a friend with no album in common has a row that says so, after the peers", async () => {
    const { host } = await load({
      friends: [
        { identity: SAM, name: "Sam" },
        { identity: BEN, name: "Ben" },
      ],
      peers: [peerOf(BEN, { name: "Ben" })],
    });
    const peerRow = await settle(host, { selector: `li[data-peer="${BEN}"]` });
    const friendRow = await settle(host, { selector: `li[data-friend="${SAM}"]` });
    expect(
      peerRow.compareDocumentPosition(friendRow) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(friendRow.parentElement).toBe(peerRow.parentElement);
    expect(must(friendRow, { selector: ".font-medium" }).textContent).toBe("Sam");
    expect(must(friendRow, { selector: ".text-sm" }).textContent).toBe(
      copy("peers.no_shared_album"),
    );
  });

  test("a blocked friend has no row", async () => {
    const { host } = await load({
      friends: [
        { identity: SAM, name: "Sam" },
        { identity: BEN, name: "Ben" },
      ],
      blocked: [{ identity: SAM, name: "Sam" }],
    });
    await settle(host, { selector: `li[data-friend="${BEN}"]` });
    expect(host.querySelector(`li[data-friend="${SAM}"]`)).toBeNull();
  });

  test("a tap on a friend who is no peer opens the friend sheet with the Remove row", async () => {
    const { host } = await load({
      friends: [{ identity: SAM, name: "Sam" }],
      peers: [peerOf(CAL, { name: "Cal" })],
    });
    await settle(host, { selector: `li[data-friend="${SAM}"]` });
    tap(host, { selector: `li[data-friend="${SAM}"] button` });
    const remove = await settle(host, { selector: "[data-friend-remove]" });
    expect(remove.getAttribute("aria-label")).toBe(
      copy("settings_friends.remove_label", { name: "Sam" }),
    );
    const status = must(host, { selector: "dialog p.font-semibold" });
    expect(status.textContent).toBe(copy("peers.no_shared_album"));
  });

  test("a tap on a friend who is a peer opens the friend sheet, which shows how this phone reaches them", async () => {
    const { host } = await load({
      friends: [{ identity: BEN, name: "Ben" }],
      peers: [peerOf(BEN, { name: "Ben" })],
    });
    await settle(host, { selector: `li[data-peer="${BEN}"]` });
    tap(host, { selector: `li[data-peer="${BEN}"] button` });
    await settle(host, { selector: "[data-friend-remove]" });
    const status = must(host, { selector: "dialog .peer-drawing ~ p" });
    expect(status.textContent).toBe(copy("peers.connected"));
    expect(host.querySelector("[data-out-of-reach]")).toBeNull();
  });

  test("a tap on a peer who is no friend opens the peer sheet, not the friend sheet", async () => {
    const { host } = await load({
      friends: [{ identity: SAM, name: "Sam" }],
      peers: [peerOf(CAL, { name: "Cal" })],
    });
    await settle(host, { selector: `li[data-peer="${CAL}"]` });
    tap(host, { selector: `li[data-peer="${CAL}"] button` });
    await settle(host, { selector: 'dialog[aria-label="Cal"]' });
    expect(host.querySelector("[data-friend-remove]")).toBeNull();
  });

  test("opening the page asks which friends the phone finds; the out-of-reach line follows the answer", async () => {
    const met = deferred<unknown>();
    world.met = () => met.promise;
    const { host } = await load({ friends: [{ identity: SAM, name: "Sam" }] });
    await vi.waitFor(() => expect(world.calls.met).toBe(1));
    await settle(host, { selector: `li[data-friend="${SAM}"]` });
    tap(host, { selector: `li[data-friend="${SAM}"] button` });
    await settle(host, { selector: "[data-friend-remove]" });
    expect(host.querySelector("[data-out-of-reach]")).toBeNull();

    met.resolve([undefined, { identities: [] }]);
    const line = await settle(host, { selector: "[data-out-of-reach]" });
    expect(line.textContent).toContain(copy("settings_friends.out_of_reach", { name: "Sam" }));
  });

  test("Remove asks, then removes the friend and their row goes", async () => {
    const { host } = await load({
      friends: [{ identity: SAM, name: "Sam" }],
      peers: [peerOf(CAL, { name: "Cal" })],
    });
    await settle(host, { selector: `li[data-friend="${SAM}"]` });
    tap(host, { selector: `li[data-friend="${SAM}"] button` });
    await settle(host, { selector: "[data-friend-remove]" });
    tap(host, { selector: "[data-friend-remove]" });

    await vi.waitFor(() => expect(world.calls.removed).toEqual([SAM]));
    expect(world.calls.confirms[0]).toMatchObject({
      title: copy("settings_friends.confirm_title", { name: "Sam" }),
      tone: "danger",
    });
    await vi.waitFor(() => expect(host.querySelector(`li[data-friend="${SAM}"]`)).toBeNull());
    expect(host.querySelector("[data-friend-remove]")).toBeNull();
  });

  test("while a friend is taken out of albums, the line shows and friend rows are disabled", async () => {
    const removing = deferred<unknown>();
    world.removeMember = () => removing.promise;
    world.checkbox = { ok: true, checked: true };
    const { host } = await load({
      friends: [
        { identity: SAM, name: "Sam" },
        { identity: BEN, name: "Ben" },
      ],
      peers: [peerOf(CAL, { name: "Cal" })],
      albums: [
        {
          id: "s",
          name: "Summer",
          role: "creator",
          members: 2,
          identities: [{ key: "bs", identity: SAM }],
        },
      ],
    });
    await settle(host, { selector: `li[data-friend="${SAM}"]` });
    tap(host, { selector: `li[data-friend="${SAM}"] button` });
    await settle(host, { selector: "[data-friend-remove]" });
    tap(host, { selector: "[data-friend-remove]" });

    const line = await settle(host, { selector: "p[role='status']" });
    expect(line.textContent).toContain(
      copy("settings_friends.removing_from", { name: "Sam", albums: "Summer" }),
    );
    expect(
      must<HTMLButtonElement>(host, { selector: `li[data-friend="${BEN}"] button` }).disabled,
    ).toBe(true);
    removing.resolve([undefined, {}]);
  });

  test("when the first read of peers failed, the friends still show", async () => {
    world.report = () => Promise.resolve([{ message: "no answer" }, undefined]);
    const { host } = await load({ friends: [{ identity: SAM, name: "Sam" }] });
    const row = await settle(host, { selector: `li[data-friend="${SAM}"]` });
    expect(must(row, { selector: ".text-sm" }).textContent).toBe("");
    expect(host.textContent).toContain(copy("peers.could_not_read"));
  });

  test("while the first read of peers runs, no list shows", async () => {
    world.report = () => new Promise(() => {});
    const { host } = await load({ friends: [{ identity: SAM, name: "Sam" }] });
    await vi.waitFor(() => expect(world.calls.listed).toBe(1));
    await new Promise((done) => setTimeout(done, 0));
    expect(host.querySelector("li[data-friend]")).toBeNull();
    expect(host.querySelector("li[data-peer]")).toBeNull();
  });

  test("with nobody on the page the albums are the main way on; with somebody it is adding a friend", async () => {
    const { host: empty } = await load();
    await settle(empty, { selector: "a.ui-btn-primary" });
    expect(must(empty, { selector: "[data-add-friend]" }).classList.contains("ui-btn-ghost")).toBe(
      true,
    );
    const { host } = await load({ friends: [{ identity: SAM, name: "Sam" }] });
    await settle(host, { selector: `li[data-friend="${SAM}"]` });
    expect(must(host, { selector: "[data-add-friend]" }).classList.contains("ui-btn-primary")).toBe(
      true,
    );
  });

  test("the add-a-friend row is on the page", async () => {
    const { host } = await load();
    const add = await settle(host, { selector: "[data-add-friend]" });
    expect(add.textContent).toContain(copy("friend_link.add_a_friend"));
  });
});
