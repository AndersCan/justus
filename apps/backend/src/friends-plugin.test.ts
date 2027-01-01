import { describe, expect, test } from "vite-plus/test";
import { CoreError } from "@ekrooh/bare/core";
import { createFriendsPlugin } from "./friends-plugin";
import { createHash } from "node:crypto";
import type { FriendWords } from "@justus/core";
import type { AcceptedLink } from "./friends/friend-links";
import type { FriendLinkMessages } from "./friends/friend-link-messages";
import { posix } from "node:path";
import { createFriendsStore, type FriendsStore } from "./friends-store";
import { createFakeFiles } from "../test/fakes/fake-files.ts";

const crypto = { createHash } as unknown as Parameters<typeof createFriendsPlugin>[0]["crypto"];
const A = "a".repeat(64);
const B = "b".repeat(64);
const KIM = "c".repeat(64);
const LEE = "d".repeat(64);
function noOwnComputers(): readonly string[] {
  return [];
}

/** The friend links of a phone that nobody talks to. It made the link with the fingerprint A. */
function fakeLinks() {
  const accepted: AcceptedLink[] = [];
  const gone: string[] = [];
  const own = { secret: B, owner: A, name: "Ada" };
  let newcomers: readonly string[] = [A];
  const links: FriendLinkMessages = {
    start() {},
    full: () => undefined,
    met: () => [A],
    link: () => own,
    heldBy: () => [A],
    renew: () => ({ ...own, secret: A }),
    accepted: () => accepted,
    newcomers: () => newcomers,
    newcomerSeen: () => void (newcomers = []),
    accept: (link) => accepted.push({ ...link, state: "waiting" }) <= 2,
    forget(options) {
      const at = accepted.findIndex(({ secret }) => secret === options.secret);
      if (at !== -1) accepted.splice(at, 1);
    },
    isOwn: (link) => link.owner === A,
    isComputer: () => false,
    friendGone: (options) => void gone.push(options.identity),
    peopleChanged() {},
    meet() {},
    hear: () => Promise.resolve(),
    close() {},
  };
  return { links: () => Promise.resolve(links), gone };
}

function invoke(
  plugin: ReturnType<typeof createFriendsPlugin>,
  event: string,
  args: Record<string, unknown>,
) {
  const adapter = plugin.runtimes.bare;
  if (!adapter?.invoke) throw new Error("no invoke adapter");
  return adapter.invoke(event, args, { runtime: "bare", payload: new Uint8Array() });
}

describe("justus.friends plugin", () => {
  test("list and add round-trip through the store", async () => {
    const stored: { identity: string; name: string }[] = [];
    const store: FriendsStore = {
      damage: () => undefined,
      list: () => [null, stored],
      add: async (identity, name) => {
        stored.push({ identity, name });
        return [null, { identity, name }];
      },
      rename: async (identity, name) => {
        const f = stored.find((x) => x.identity === identity);
        if (!f) return [new CoreError("justus.friends/not-found", "no"), null];
        f.name = name;
        return [null, { identity, name }];
      },
      remove: async (identity) => {
        const at = stored.findIndex((f) => f.identity === identity);
        if (at >= 0) stored.splice(at, 1);
        return [null, { removed: at >= 0 }];
      },
    };
    const removed: (string | undefined)[] = [];
    const { links, gone } = fakeLinks();
    const plugin = createFriendsPlugin({
      onChanged: (change) => removed.push(change.removed),
      store,
      ownIdentity: () => B,
      crypto,
      ownComputerIdentities: noOwnComputers,
      links,
    });
    expect(await invoke(plugin, "friends.add", { identity: A, name: "Sam" })).toEqual([
      null,
      { friend: { identity: A, name: "Sam" } },
    ]);
    expect(await invoke(plugin, "friends.list", {})).toEqual([
      null,
      { friends: [{ identity: A, name: "Sam" }] },
    ]);
    expect(await invoke(plugin, "friends.rename", { identity: A, name: "Samuel" })).toEqual([
      null,
      { friend: { identity: A, name: "Samuel" } },
    ]);
    const [renameErr] = await invoke(plugin, "friends.rename", {
      identity: "b".repeat(64),
      name: "X",
    });
    expect(renameErr?.code).toBe("justus.friends/not-found");
    expect(await invoke(plugin, "friends.remove", { identity: A })).toEqual([
      null,
      { removed: true },
    ]);
    expect(await invoke(plugin, "friends.list", {})).toEqual([null, { friends: [] }]);
    expect(gone).toEqual([A]);
    // Its person's computers hear who was taken off.
    expect(removed.at(-1)).toBe(A);
  });

  describe("own computers are not friends", () => {
    interface WithFriendsOptions {
      own: () => readonly string[];
      newcomers?: readonly string[];
    }

    /** A phone with the friends Sam (A), Kim and Lee, in that order; `own` says which are own computers. */
    async function withFriends(options: WithFriendsOptions) {
      const { links } = fakeLinks();
      const plugin = createFriendsPlugin({
        store: createFriendsStore({ dir: "/data", files: createFakeFiles(), paths: posix }),
        ownIdentity: () => B,
        crypto,
        links: async () => ({ ...(await links()), newcomers: () => options.newcomers ?? [] }),
        ownComputerIdentities: options.own,
      });
      await invoke(plugin, "friends.add", { identity: A, name: "Sam" });
      await invoke(plugin, "friends.add", { identity: KIM, name: "Kim" });
      await invoke(plugin, "friends.add", { identity: LEE, name: "Lee" });
      return plugin;
    }
    const sam = { identity: A, name: "Sam" };
    const kim = { identity: KIM, name: "Kim" };
    const lee = { identity: LEE, name: "Lee" };

    test("an own computer is left out of the list and of the newcomers, the rest keep their order", async () => {
      const plugin = await withFriends({
        own: () => [KIM],
        newcomers: [A, KIM, LEE],
      });
      expect(await invoke(plugin, "friends.list", {})).toEqual([null, { friends: [sam, lee] }]);
      const [, newcomers] = await invoke(plugin, "friends.newcomers", {});
      expect(newcomers).toEqual({ friends: [sam, lee] });
    });

    test("a computer that is no longer its person's own is a friend again", async () => {
      let own: readonly string[] = [KIM];
      const plugin = await withFriends({ own: () => own });
      expect(await invoke(plugin, "friends.list", {})).toEqual([null, { friends: [sam, lee] }]);
      own = [];
      expect(await invoke(plugin, "friends.list", {})).toEqual([
        null,
        { friends: [sam, kim, lee] },
      ]);
    });
  });

  describe("friend links", () => {
    const { links } = fakeLinks();
    const plugin = createFriendsPlugin({
      store: createFriendsStore({ dir: "/data", files: createFakeFiles(), paths: posix }),
      ownIdentity: () => B,
      crypto,
      ownComputerIdentities: noOwnComputers,
      links,
    });
    const link = { secret: "C".repeat(64), owner: B, name: " Ben".padEnd(64, "n") };

    test("a link is accepted with its keys in lower case and its name cut", async () => {
      const [, result] = await invoke(plugin, "friends.acceptLink", link);
      const name = "Ben".padEnd(40, "n");
      const accepted = [{ secret: "c".repeat(64), owner: B, name, state: "waiting" }];
      expect(result).toEqual({ accepted });
      expect(await invoke(plugin, "friends.forgetAccept", { secret: link.secret })).toEqual([
        null,
        { accepted: [] },
      ]);
    });

    test("this phone's own link, a damaged one and one too many are refused", async () => {
      async function codeOf(args: Record<string, unknown>) {
        return (await invoke(plugin, "friends.acceptLink", args))[0]?.code;
      }
      expect(await codeOf({ ...link, owner: A })).toBe("justus.friends/own-link");
      expect(await codeOf({ ...link, secret: "not a key" })).toBe("justus.friends/invalid-link");
      expect(await codeOf(link)).toBeUndefined();
      expect(await codeOf(link)).toBeUndefined();
      expect(await codeOf(link)).toBe("justus.friends/too-many-waiting");
    });

    test("a friend who came by the link is told of by name until they were shown", async () => {
      await invoke(plugin, "friends.add", { identity: A, name: "Sam" });
      const [, came] = await invoke(plugin, "friends.newcomers", {});
      await invoke(plugin, "friends.newcomerSeen", { identity: A });
      const [, after] = await invoke(plugin, "friends.newcomers", {});
      expect([came, after]).toEqual([{ friends: [{ identity: A, name: "Sam" }] }, { friends: [] }]);
    });

    test("a phone that was replaced shows no link and makes none", async () => {
      const replaced = createFriendsPlugin({
        store: createFriendsStore({ dir: "/data", files: createFakeFiles(), paths: posix }),
        ownIdentity: () => B,
        crypto,
        ownComputerIdentities: noOwnComputers,
        links: async () => ({ ...(await links()), link: () => undefined, renew: () => undefined }),
      });
      for (const name of ["friends.link", "friends.renewLink"]) {
        const [error] = await invoke(replaced, name, {});
        expect(error?.code).toBe("justus.friends/not-their-phone");
      }
    });

    test("a computer of somebody shows no link, makes none and accepts none", async () => {
      const stored: unknown[] = [];
      const computer = createFriendsPlugin({
        store: createFriendsStore({ dir: "/data", files: createFakeFiles(), paths: posix }),
        ownIdentity: () => B,
        crypto,
        ownComputerIdentities: noOwnComputers,
        links: async () => ({
          ...(await links()),
          isComputer: () => true,
          link: () => undefined,
          renew: () => undefined,
          accept: (accepted) => (stored.push(accepted), true),
        }),
      });
      const [[shown], [renewed], [accepted]] = await Promise.all([
        invoke(computer, "friends.link", {}),
        invoke(computer, "friends.renewLink", {}),
        invoke(computer, "friends.acceptLink", link),
      ]);
      expect([shown?.code, renewed?.code, accepted?.code]).toEqual([
        "justus.friends/not-their-phone",
        "justus.friends/not-their-phone",
        "justus.friends/not-their-phone",
      ]);
      expect(stored).toEqual([]);
    });

    test("asking who has the link makes none", async () => {
      const kept = await links();
      let made = 0;
      const counted = createFriendsPlugin({
        store: createFriendsStore({ dir: "/data", files: createFakeFiles(), paths: posix }),
        ownIdentity: () => B,
        crypto,
        ownComputerIdentities: noOwnComputers,
        links: async () => ({ ...kept, link: () => ((made += 1), kept.link()) }),
      });
      expect(await invoke(counted, "friends.linkHolders", {})).toEqual([null, { heldBy: [A] }]);
      expect(made).toBe(0);
    });

    test("a new link takes the place of the one before", async () => {
      const [, before] = await invoke(plugin, "friends.link", {});
      const [, after] = await invoke(plugin, "friends.renewLink", {});
      expect(after).not.toEqual(before);
    });
  });

  describe("friends.words", () => {
    const store = {} as FriendsStore;
    const as = (own: string | undefined) =>
      createFriendsPlugin({
        store,
        ownIdentity: () => own,
        crypto,
        links: fakeLinks().links,
        ownComputerIdentities: noOwnComputers,
      });

    test("each phone gets as its own words what the other reads for it", async () => {
      const [, ab] = await invoke(as(A), "friends.words", { identity: B });
      const [, ba] = await invoke(as(B), "friends.words", { identity: A });
      const onA = (ab as { words: FriendWords }).words;
      expect(onA.theirs).toMatch(/^[a-z]+( [a-z]+){5}$/);
      expect((ba as { words: FriendWords }).words).toEqual({
        theirs: onA.yours,
        yours: onA.theirs,
      });
      expect(onA.yours).not.toBe(onA.theirs);
    });

    test("a phone reads its own words, the ones others see for it", async () => {
      const [, own] = await invoke(as(A), "friends.ownWords", {});
      const [, seen] = await invoke(as(B), "friends.words", { identity: A });
      expect((own as { words: string }).words).toBe((seen as { words: FriendWords }).words.theirs);
    });

    test("no own words before the own identity is known", async () => {
      expect(await invoke(as(undefined), "friends.ownWords", {})).toEqual([null, {}]);
    });

    test("uppercase identity gives the same words", async () => {
      const [, lower] = await invoke(as(A), "friends.words", { identity: B });
      const [, upper] = await invoke(as(A), "friends.words", { identity: B.toUpperCase() });
      expect(upper).toEqual(lower);
    });

    test("a non-hex identity is refused", async () => {
      const [e] = await invoke(as(A), "friends.words", { identity: "nope" });
      expect(e?.code).toBe("justus.friends/invalid-key");
    });

    test("no words before the own identity is known, or for the own identity", async () => {
      expect(await invoke(as(undefined), "friends.words", { identity: B })).toEqual([null, {}]);
      expect(await invoke(as(A), "friends.words", { identity: A })).toEqual([null, {}]);
      expect(await invoke(as(A.toUpperCase()), "friends.words", { identity: A })).toEqual([
        null,
        {},
      ]);
      expect(await invoke(as(A), "friends.words", { identity: A.toUpperCase() })).toEqual([
        null,
        {},
      ]);
    });
  });
});
