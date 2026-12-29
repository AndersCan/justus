import { invokeEvent, type EventSpec } from "@ekrooh/bare/core";
import type { AcceptedFriendLink, Friend, FriendLink, FriendsFull, FriendWords } from "./types";

/** Local, never replicated: the names this device gave to people, keyed by
 * their identity key. Both calls are fast file reads or writes. */
const FRIENDS_TIMEOUT_MS = 5_000;

/** Friend links wait until the albums are open. */
const LINK_TIMEOUT_MS = 30_000;

export const friendSpecs = {
  list: {
    pluginId: "justus.friends",
    name: "friends.list",
    args: {} as Record<string, never>,
    result: {} as { friends: Friend[] },
  },
  add: {
    pluginId: "justus.friends",
    name: "friends.add",
    args: {} as { identity: string; name: string },
    result: {} as { friend: Friend },
  },
  rename: {
    pluginId: "justus.friends",
    name: "friends.rename",
    args: {} as { identity: string; name: string },
    result: {} as { friend: Friend },
  },
  remove: {
    pluginId: "justus.friends",
    name: "friends.remove",
    args: {} as { identity: string },
    result: {} as { removed: boolean },
  },
  words: {
    pluginId: "justus.friends",
    name: "friends.words",
    args: {} as { identity: string },
    result: {} as { words?: FriendWords },
  },
  ownWords: {
    pluginId: "justus.friends",
    name: "friends.ownWords",
    args: {} as Record<string, never>,
    result: {} as { words?: string },
  },
  link: {
    pluginId: "justus.friends",
    name: "friends.link",
    args: {} as Record<string, never>,
    result: {} as { link: FriendLink; full?: FriendsFull },
  },
  /** Who has this phone's link, by every identity of theirs: blocking one of them ends it. Nobody when there is no link, and none is made. */
  linkHolders: {
    pluginId: "justus.friends",
    name: "friends.linkHolders",
    args: {} as Record<string, never>,
    result: {} as { heldBy: readonly string[] },
  },
  renewLink: {
    pluginId: "justus.friends",
    name: "friends.renewLink",
    args: {} as Record<string, never>,
    result: {} as { link: FriendLink; full?: FriendsFull },
  },
  acceptLink: {
    pluginId: "justus.friends",
    name: "friends.acceptLink",
    args: {} as FriendLink,
    result: {} as { accepted: readonly AcceptedFriendLink[] },
  },
  acceptedLinks: {
    pluginId: "justus.friends",
    name: "friends.acceptedLinks",
    args: {} as Record<string, never>,
    result: {} as { accepted: readonly AcceptedFriendLink[] },
  },
  newcomers: {
    pluginId: "justus.friends",
    name: "friends.newcomers",
    args: {} as Record<string, never>,
    result: {} as { friends: readonly Friend[]; full?: FriendsFull },
  },
  newcomerSeen: {
    pluginId: "justus.friends",
    name: "friends.newcomerSeen",
    args: {} as { identity: string },
    result: {} as Record<string, never>,
  },
  /** The friends this phone finds without an album. Empty on a new phone: the names came along, the ways to meet did not. */
  met: {
    pluginId: "justus.friends",
    name: "friends.met",
    args: {} as Record<string, never>,
    result: {} as { identities: readonly string[] },
  },
  forgetAccept: {
    pluginId: "justus.friends",
    name: "friends.forgetAccept",
    args: {} as { secret: string },
    result: {} as { accepted: readonly AcceptedFriendLink[] },
  },
} as const satisfies Record<string, EventSpec<any, any>>;

export const friendEvents = {
  list() {
    return invokeEvent(friendSpecs.list, {}, null, FRIENDS_TIMEOUT_MS);
  },
  add(identity: string, name: string) {
    return invokeEvent(friendSpecs.add, { identity, name }, null, FRIENDS_TIMEOUT_MS);
  },
  rename(identity: string, name: string) {
    return invokeEvent(friendSpecs.rename, { identity, name }, null, FRIENDS_TIMEOUT_MS);
  },
  remove(identity: string) {
    return invokeEvent(friendSpecs.remove, { identity }, null, FRIENDS_TIMEOUT_MS);
  },
  words(identity: string) {
    return invokeEvent(friendSpecs.words, { identity }, null, FRIENDS_TIMEOUT_MS);
  },
  /** This phone's own six words; none until its identity has been read. */
  ownWords() {
    return invokeEvent(friendSpecs.ownWords, {}, null, FRIENDS_TIMEOUT_MS);
  },
  /** This phone's friend link; made at the first call. */
  link() {
    return invokeEvent(friendSpecs.link, {}, null, LINK_TIMEOUT_MS);
  },
  linkHolders() {
    return invokeEvent(friendSpecs.linkHolders, {}, null, LINK_TIMEOUT_MS);
  },
  /** Ends this phone's friend link and makes another. */
  renewLink() {
    return invokeEvent(friendSpecs.renewLink, {}, null, LINK_TIMEOUT_MS);
  },
  acceptLink(link: FriendLink) {
    return invokeEvent(friendSpecs.acceptLink, link, null, LINK_TIMEOUT_MS);
  },
  acceptedLinks() {
    return invokeEvent(friendSpecs.acceptedLinks, {}, null, LINK_TIMEOUT_MS);
  },
  /** Friends who came by this phone's link and were not shown to the person yet. */
  newcomers() {
    return invokeEvent(friendSpecs.newcomers, {}, null, LINK_TIMEOUT_MS);
  },
  met() {
    return invokeEvent(friendSpecs.met, {}, null, LINK_TIMEOUT_MS);
  },
  newcomerSeen(identity: string) {
    return invokeEvent(friendSpecs.newcomerSeen, { identity }, null, LINK_TIMEOUT_MS);
  },
  /** Takes back an accept, or puts away one that ended. */
  forgetAccept(secret: string) {
    return invokeEvent(friendSpecs.forgetAccept, { secret }, null, LINK_TIMEOUT_MS);
  },
};
