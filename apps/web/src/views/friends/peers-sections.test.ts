// @vitest-environment happy-dom
import type { Peer, PeerLink } from "@justus/core";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { copy } from "../../copy/copy";
import { COMPUTERS_ID } from "../../machines/peers/own-computers";
import {
  BEN,
  CAL,
  fakeConfirm,
  fakeGateway,
  load as loadPage,
  newWorld,
  peerOf,
  removeHosts,
  resetWorld,
  type Setup,
  settle,
  tap,
} from "./page.test-helper";

const world = newWorld();
vi.mock("../../gateway", () => fakeGateway(world));
vi.mock("../confirm", () => fakeConfirm(world));

const MAC = "d".repeat(64);
const LAPTOP = "e".repeat(64);

function load(setup?: Setup) {
  return loadPage(world, setup);
}

/** An own computer of this phone's owner, in the given state of reach. */
interface PeerStateOptions {
  name: string;
  state: PeerLink["state"];
}

function computerOf(id: string, options: PeerStateOptions): Peer {
  return {
    ...peerOf(id, { name: options.name }),
    isOwnComputer: true,
    link: { state: options.state },
  };
}

/** A person, in the given state of reach. */
function personOf(id: string, options: PeerStateOptions): Peer {
  return { ...peerOf(id, { name: options.name }), link: { state: options.state } };
}

interface SectionOptions {
  selector: string;
}

/** The data-peer ids of the rows of a section, in the order drawn. */
function rowIdsIn(root: ParentNode, options: SectionOptions): string[] {
  return [...root.querySelectorAll(`${options.selector} li[data-peer]`)].map(
    (row) => row.getAttribute("data-peer") ?? "",
  );
}

/** The names drawn in the rows of a section. */
function namesIn(root: ParentNode, options: SectionOptions): string[] {
  return [...root.querySelectorAll(`${options.selector} li[data-peer] .font-medium`)].map(
    (name) => name.textContent ?? "",
  );
}

beforeEach(() => {
  resetWorld(world);
});

afterEach(() => {
  removeHosts();
});

describe("Peers page: own computers and people in their own sections", () => {
  test("an own computer and a person with the same name are each in their section; only the computer has the badge", async () => {
    const { host } = await load({
      peers: [
        computerOf(MAC, { name: "Ann", state: "connected" }),
        personOf(BEN, { name: "Ann", state: "connected" }),
      ],
    });
    const computer = await settle(host, {
      selector: `[data-peers-computers] li[data-peer="${MAC}"]`,
    });
    const person = await settle(host, { selector: `[data-peers-people] li[data-peer="${BEN}"]` });
    expect(computer.querySelector("[data-computers-badge]")).not.toBeNull();
    expect(person.querySelector("[data-computers-badge]")).toBeNull();
    expect(host.querySelector(`[data-peers-computers] li[data-peer="${BEN}"]`)).toBeNull();
    expect(host.querySelector(`[data-peers-people] li[data-peer="${MAC}"]`)).toBeNull();
  });

  test("an own computer whose identity is a saved friend opens the peer sheet and has no row under people", async () => {
    const { host } = await load({
      friends: [{ identity: MAC, name: "Ann" }],
      peers: [computerOf(MAC, { name: "Mac", state: "connected" })],
    });
    await settle(host, { selector: `[data-peers-computers] li[data-peer="${MAC}"]` });
    expect(host.querySelector(`[data-peers-people] li[data-peer="${MAC}"]`)).toBeNull();
    expect(host.querySelector(`li[data-friend="${MAC}"]`)).toBeNull();

    tap(host, { selector: `li[data-peer="${MAC}"] button` });
    await settle(host, { selector: 'dialog[aria-label="Mac"]' });
    expect(host.querySelector("[data-friend-remove]")).toBeNull();
  });

  test("two own computers are two rows, and no row is called like the group", async () => {
    const { host } = await load({
      peers: [
        computerOf(MAC, { name: "Mac", state: "connected" }),
        computerOf(LAPTOP, { name: "Laptop", state: "connected" }),
      ],
    });
    await settle(host, { selector: `[data-peers-computers] li[data-peer="${LAPTOP}"]` });
    const names = namesIn(host, { selector: "[data-peers-computers]" });
    expect(names.sort()).toEqual(["Laptop", "Mac"]);
    expect(names).not.toContain(copy("home_computers.title"));
    expect(host.querySelector(`li[data-peer="${COMPUTERS_ID}"]`)).toBeNull();
  });

  test("only own computers: the computers section shows, no people section", async () => {
    const { host } = await load({ peers: [computerOf(MAC, { name: "Mac", state: "connected" })] });
    await settle(host, { selector: `[data-peers-computers] li[data-peer="${MAC}"]` });
    expect(host.querySelector("[data-peers-people]")).toBeNull();
  });

  test("only people: the people section shows, no computers section", async () => {
    const { host } = await load({ peers: [personOf(BEN, { name: "Ben", state: "connected" })] });
    await settle(host, { selector: `[data-peers-people] li[data-peer="${BEN}"]` });
    expect(host.querySelector("[data-peers-computers]")).toBeNull();
  });

  test("nobody: neither section shows", async () => {
    const { host } = await load();
    await settle(host, { selector: "a.ui-btn-primary" });
    expect(host.querySelector("[data-peers-computers]")).toBeNull();
    expect(host.querySelector("[data-peers-people]")).toBeNull();
  });

  test("each section puts not-connected before connected on its own", async () => {
    const { host } = await load({
      peers: [
        computerOf(MAC, { name: "Mac", state: "connected" }),
        computerOf(LAPTOP, { name: "Laptop", state: "looking" }),
        personOf(BEN, { name: "Ben", state: "connected" }),
        personOf(CAL, { name: "Cal", state: "looking" }),
      ],
    });
    await settle(host, { selector: `[data-peers-people] li[data-peer="${BEN}"]` });
    expect(rowIdsIn(host, { selector: "[data-peers-computers]" })).toEqual([LAPTOP, MAC]);
    expect(rowIdsIn(host, { selector: "[data-peers-people]" })).toEqual([CAL, BEN]);
  });
});
