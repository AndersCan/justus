import type { Friend, Peer } from "@justus/core";
import { vi } from "vite-plus/test";

export interface ConfirmCall {
  title: string;
  tone?: string;
}

export interface Person {
  identity: string;
  name: string;
}

export interface CallLog {
  listed: number;
  met: number;
  removed: string[];
  removedFromAlbum: string[];
  confirms: ConfirmCall[];
}

/** What the fake gateway answers, and what it was asked. Handwritten: no mock library. */
export interface PageWorld {
  friends: Person[];
  blocked: Person[];
  albums: unknown[];
  peers: Peer[];
  report: () => Promise<unknown>;
  met: () => Promise<unknown>;
  removeMember: () => Promise<unknown>;
  confirmAction: boolean;
  checkbox: { ok: boolean; checked: boolean };
  calls: CallLog;
}

function answerNothing(): Promise<unknown> {
  return Promise.resolve([undefined, {}]);
}

function freshCalls(): CallLog {
  return { listed: 0, met: 0, removed: [], removedFromAlbum: [], confirms: [] };
}

/** A phone with nothing on it: no friends, peers or albums, and answers that read nothing wrong. */
export function newWorld(): PageWorld {
  const world: PageWorld = {
    friends: [],
    blocked: [],
    albums: [],
    peers: [],
    report: () =>
      Promise.resolve([undefined, { now: 0, isOnline: true, known: [], answered: [], peers: [] }]),
    met: answerNothing,
    removeMember: answerNothing,
    confirmAction: true,
    checkbox: { ok: true, checked: true },
    calls: freshCalls(),
  };
  resetWorld(world);
  return world;
}

/** The gateway module the page reads, answering from the world. Used by `vi.mock` factories in the test files. */
export function fakeGateway(world: PageWorld) {
  return {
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
        words: () => Promise.resolve([undefined, { words: { theirs: "early", yours: "maple" } }]),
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
  };
}

/** The confirm module, answering from the world and recording each question. */
export function fakeConfirm(world: PageWorld) {
  return {
    confirmAction: (options: ConfirmCall) => {
      world.calls.confirms.push(options);
      return Promise.resolve(world.confirmAction);
    },
    confirmWithCheckbox: (options: ConfirmCall) => {
      world.calls.confirms.push(options);
      return Promise.resolve(world.checkbox);
    },
  };
}

export const BEN = "b".repeat(64);
export const SAM = "a".repeat(64);
export const CAL = "c".repeat(64);

const hosts: HTMLElement[] = [];

export interface Setup {
  friends?: Friend[];
  peers?: Peer[];
  blocked?: Person[];
  albums?: unknown[];
  opened?: boolean;
}

interface PeerOptions {
  name: string;
}

export function peerOf(id: string, options: PeerOptions): Peer {
  return { id, name: options.name, albums: [], link: { state: "connected" } };
}

interface SelectOptions {
  selector: string;
}

export function must<T extends Element>(root: ParentNode, options: SelectOptions): T {
  const found = root.querySelector<T>(options.selector);
  if (found === null) throw new Error(`no element for ${options.selector}`);
  return found;
}

/** Waits until the element is drawn, then returns it. */
export async function settle<T extends Element>(
  root: ParentNode,
  options: SelectOptions,
): Promise<T> {
  await vi.waitFor(() => must(root, options));
  return must<T>(root, options);
}

export function tap(root: ParentNode, options: SelectOptions): void {
  must<HTMLElement>(root, options).click();
}

export function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** Sets the data the page reads, then loads the page fresh: its actors read the gateway when they are made. */
export async function load(world: PageWorld, setup: Setup = {}) {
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

/** Back to an empty phone, as before each test. */
export function resetWorld(world: PageWorld): void {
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
  world.calls = freshCalls();
}

/** Takes every page loaded by {@link load} out of the document. */
export function removeHosts(): void {
  for (const host of hosts.splice(0)) host.remove();
}
