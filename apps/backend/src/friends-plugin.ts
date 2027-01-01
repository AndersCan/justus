import { type CoreError, definePlugin, type Either, err } from "@ekrooh/bare/core";
import { FRIEND_NAME_MAX, FriendError, type FriendsFull, friendSpecs } from "@justus/core";
import type { FriendLinkMessages, FriendLinkShown } from "./friends/friend-link-messages";
import type { FriendsStore } from "./friends-store";
import { cutName } from "./cut-name";
import { isHexKey, peerName } from "./membership/records";
import { checkCode } from "./membership/check-code";

export interface FriendsPluginOptions {
  store: FriendsStore;
  ownIdentity: () => string | undefined;
  crypto: Pick<typeof import("bare-crypto"), "createHash">;
  /** Called after a friend is added or removed, so profile pictures can be rechecked. */
  /** `removed`: whom the person took off their list. */
  onChanged?: (change: { removed?: string }) => void;
  links: () => Promise<FriendLinkMessages>;
  /** The identities of this person's own computers (lower case): they are not friends, so the lists leave them out. Rejected: the lists are unfiltered. */
  ownComputerIdentities: () => Promise<readonly string[]>;
}

type IfFull = { full?: FriendsFull };

function ifFull(links: FriendLinkMessages): IfFull {
  const full = links.full();
  return full === undefined ? {} : { full };
}

interface WithoutOwnComputersOptions<T> {
  friends: readonly T[];
}

/** The friends without this person's own computers, in the same order. If the own computers cannot be told, all of them. */
async function withoutOwnComputers<T extends { identity: string }>(
  deps: FriendsPluginOptions,
  options: WithoutOwnComputersOptions<T>,
): Promise<T[]> {
  const own = await deps.ownComputerIdentities().then(
    (identities) => new Set(identities.map((identity) => identity.toLowerCase())),
    () => new Set<string>(),
  );
  return options.friends.filter(({ identity }) => !own.has(identity.toLowerCase()));
}

interface LinkAnswerOptions {
  links: FriendLinkMessages;
}

function linkAnswer(
  link: FriendLinkShown | undefined,
  options: LinkAnswerOptions,
): Either<CoreError, { link: FriendLinkShown } & IfFull> {
  return link === undefined
    ? err(FriendError.NOT_THEIR_PHONE, "this phone is not its person's any more")
    : [null, { link, ...ifFull(options.links) }];
}

/** The `justus.friends` plugin: the names this device gave to people. */
export function createFriendsPlugin(deps: FriendsPluginOptions) {
  return definePlugin("justus.friends", friendSpecs, {
    capabilities: ["friends"],
    invoke: {
      list: async () => {
        const [e, friends] = deps.store.list();
        if (e) return [e, null];
        return [null, { friends: await withoutOwnComputers(deps, { friends }) }];
      },
      add: async (args) => {
        const [e, friend] = await deps.store.add(args.identity, args.name);
        if (!e) deps.onChanged?.({});
        return e ? [e, null] : [null, { friend }];
      },
      rename: async (args) => {
        const [e, friend] = await deps.store.rename(args.identity, args.name);
        if (!e) deps.onChanged?.({});
        return e ? [e, null] : [null, { friend }];
      },
      remove: async (args) => {
        const [e, result] = await deps.store.remove(args.identity);
        if (!e) {
          const identity = args.identity.toLowerCase();
          // Not waited for: the friend is off the list, also while the albums still open.
          void deps
            .links()
            .then((links) => links.friendGone({ identity }))
            .catch((error: unknown) => console.error(`[justus] friend link: ${String(error)}`));
          deps.onChanged?.({ removed: identity });
        }
        return e ? [e, null] : [null, result];
      },
      words: async (args) => {
        if (!isHexKey(args.identity)) {
          return err(FriendError.INVALID_KEY, "identity must be 64 hex characters");
        }
        const own = deps.ownIdentity();
        if (own === undefined || own.toLowerCase() === args.identity.toLowerCase()) {
          return [null, {}];
        }
        const theirs = checkCode(args.identity, deps.crypto);
        return [null, { words: { theirs, yours: checkCode(own, deps.crypto) } }];
      },
      ownWords: async () => {
        const own = deps.ownIdentity();
        return [null, own === undefined ? {} : { words: checkCode(own, deps.crypto) }];
      },
      link: async () => {
        const links = await deps.links();
        return linkAnswer(links.link(), { links });
      },
      linkHolders: async () => [null, { heldBy: (await deps.links()).heldBy() }],
      renewLink: async () => {
        const links = await deps.links();
        return linkAnswer(links.renew(), { links });
      },
      acceptLink: async (args) => {
        const { secret, owner } = args;
        if (!isHexKey(secret) || !isHexKey(owner)) {
          return err(FriendError.INVALID_LINK, "not a friend link");
        }
        const name = cutName(peerName(args.name, ""), { max: FRIEND_NAME_MAX });
        const link = { secret: secret.toLowerCase(), owner: owner.toLowerCase(), name };
        const links = await deps.links();
        if (links.isOwn(link)) return err(FriendError.OWN_LINK, "this phone's own friend link");
        if (links.full() === "friends") {
          return err(FriendError.LIST_FULL, "the friends list is full");
        }
        if (!links.accept(link)) {
          return err(FriendError.TOO_MANY_WAITING, "too many friend links wait for an answer");
        }
        return [null, { accepted: links.accepted() }];
      },
      acceptedLinks: async () => [null, { accepted: (await deps.links()).accepted() }],
      newcomers: async () => {
        const [error, saved] = deps.store.list();
        if (error) return [error, null];
        const links = await deps.links();
        const came = links.newcomers();
        const friends = await withoutOwnComputers(deps, {
          friends: saved.filter(({ identity }) => came.includes(identity)),
        });
        return [null, { friends, ...ifFull(links) }];
      },
      newcomerSeen: async (args) => {
        (await deps.links()).newcomerSeen({ identity: args.identity.toLowerCase() });
        return [null, {}];
      },
      met: async () => [null, { identities: (await deps.links()).met() }],
      forgetAccept: async (args) => {
        const links = await deps.links();
        links.forget({ secret: args.secret.toLowerCase() });
        return [null, { accepted: links.accepted() }];
      },
    },
  });
}
