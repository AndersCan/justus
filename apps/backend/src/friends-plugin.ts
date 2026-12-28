import { type CoreError, definePlugin, type Either, err } from "@ekrooh/bare/core";
import { FRIEND_NAME_MAX, FriendError, friendSpecs } from "@justus/core";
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
}

function linkAnswer(
  link: FriendLinkShown | undefined,
): Either<CoreError, { link: FriendLinkShown }> {
  return link === undefined
    ? err(FriendError.NOT_THEIR_PHONE, "this phone is not its person's any more")
    : [null, { link }];
}

/** The `justus.friends` plugin: the names this device gave to people. */
export function createFriendsPlugin(deps: FriendsPluginOptions) {
  return definePlugin("justus.friends", friendSpecs, {
    capabilities: ["friends"],
    invoke: {
      list: async () => {
        const [e, friends] = deps.store.list();
        return e ? [e, null] : [null, { friends }];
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
      link: async () => linkAnswer((await deps.links()).link()),
      renewLink: async () => linkAnswer((await deps.links()).renew()),
      acceptLink: async (args) => {
        const { secret, owner } = args;
        if (!isHexKey(secret) || !isHexKey(owner)) {
          return err(FriendError.INVALID_LINK, "not a friend link");
        }
        const name = cutName(peerName(args.name, ""), { max: FRIEND_NAME_MAX });
        const link = { secret: secret.toLowerCase(), owner: owner.toLowerCase(), name };
        const links = await deps.links();
        if (links.isOwn(link)) return err(FriendError.OWN_LINK, "this phone's own friend link");
        if (!links.accept(link)) {
          return err(FriendError.TOO_MANY_WAITING, "too many friend links wait for an answer");
        }
        return [null, { accepted: links.accepted() }];
      },
      acceptedLinks: async () => [null, { accepted: (await deps.links()).accepted() }],
      newcomers: async () => {
        const [error, saved] = deps.store.list();
        if (error) return [error, null];
        const came = (await deps.links()).newcomers();
        return [null, { friends: saved.filter(({ identity }) => came.includes(identity)) }];
      },
      newcomerSeen: async (args) => {
        (await deps.links()).newcomerSeen({ identity: args.identity.toLowerCase() });
        return [null, {}];
      },
      forgetAccept: async (args) => {
        const links = await deps.links();
        links.forget({ secret: args.secret.toLowerCase() });
        return [null, { accepted: links.accepted() }];
      },
    },
  });
}
