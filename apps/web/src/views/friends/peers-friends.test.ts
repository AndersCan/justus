// @vitest-environment happy-dom
import type { Peer } from "@justus/core";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { copy } from "../../copy/copy";
import {
  BEN,
  CAL,
  deferred,
  fakeConfirm,
  fakeGateway,
  load as loadPage,
  must,
  newWorld,
  peerOf,
  removeHosts,
  resetWorld,
  SAM,
  settle,
  tap,
  type Setup,
} from "./page.test-helper";

const world = newWorld();
vi.mock("../../gateway", () => fakeGateway(world));
vi.mock("../confirm", () => fakeConfirm(world));

function load(setup?: Setup) {
  return loadPage(world, setup);
}

beforeEach(() => {
  resetWorld(world);
});

afterEach(() => {
  removeHosts();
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

  test("a friend nothing gets through to leads to support about them, with one sheet open", async () => {
    const ben: Peer = {
      ...peerOf(BEN, { name: "Ben" }),
      link: { state: "stuck", trouble: "blocked" },
    };
    const { host } = await load({
      friends: [{ identity: BEN, name: "Ben" }],
      peers: [ben],
    });
    const { supportActor } = await import("../../machines/support/support");
    await settle(host, { selector: `li[data-peer="${BEN}"] button` });
    tap(host, { selector: `li[data-peer="${BEN}"] button` });
    await settle(host, { selector: "dialog [data-support]" });
    tap(host, { selector: "dialog [data-support]" });
    expect(supportActor.snapshot().context.aboutId).toBe(BEN);
    expect(host.querySelector("dialog")).toBeNull();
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
