import { describe, expect, test } from "vite-plus/test";
import type { FolderSummary, InviteLinkSummary } from "@justus/core";
import type { InviteLinkView } from "../machines/sharing/invite-link";
import { activeLinks, inviteTop, liveLinkEnd, longerTimes } from "./invite-state";

const MIN = 60_000;
const NOW = 1_000_000_000_000;
const DAY = 24 * 60 * MIN;

const folder = (invite?: { code: string; links?: InviteLinkSummary[] }) =>
  ({ id: "f1", invite }) as FolderSummary;
const link = (endsAt: number, extra: Partial<InviteLinkSummary> = {}) =>
  ({ madeAt: NOW - MIN, endsAt, ...extra }) as InviteLinkSummary;
const view = (over: Partial<InviteLinkView> = {}) =>
  ({
    state: "linkMade",
    folderId: "f1",
    validFor: "7d",
    offCode: "old",
    ...over,
  }) as InviteLinkView;
const opts = (over: Partial<InviteLinkView> = {}) => ({ view: view(over), now: NOW });

describe("activeLinks", () => {
  test("no invite gives no links", () => {
    expect(activeLinks(folder(), opts())).toStrictEqual([]);
  });
  test("an invite whose code is the one just turned off gives no links", () => {
    const f = folder({ code: "old", links: [link(NOW + DAY)] });
    expect(activeLinks(f, opts())).toStrictEqual([]);
  });
  test("links that ended now or earlier are left out; the rest end last first", () => {
    const short = link(NOW + 10 * MIN);
    const long = link(NOW + 7 * DAY);
    const f = folder({ code: "new", links: [short, link(NOW), link(NOW - DAY), long] });
    expect(activeLinks(f, opts())).toStrictEqual([long, short]);
  });
  test("a link turned off a moment ago is left out, for this folder only", () => {
    const off = link(NOW + DAY);
    const other = link(NOW + 2 * DAY);
    const f = folder({ code: "new", links: [off, other] });
    const gone = { folderId: "f1", why: "turnedOff" as const, endsAt: NOW + DAY };
    expect(activeLinks(f, opts({ gone }))).toStrictEqual([other]);
    const elsewhere = { ...gone, folderId: "f2" };
    expect(activeLinks(f, opts({ gone: elsewhere }))).toStrictEqual([other, off]);
  });
  test("a link that ran out is not left out by the turned-off rule", () => {
    const ran = link(NOW + DAY);
    const f = folder({ code: "new", links: [ran] });
    const gone = { folderId: "f1", why: "ranOut" as const, endsAt: NOW + DAY };
    expect(activeLinks(f, opts({ gone }))).toStrictEqual([ran]);
  });
  test("a link with beforeRemove is kept", () => {
    const removed = link(NOW + DAY, { beforeRemove: true });
    const f = folder({ code: "new", links: [removed] });
    expect(activeLinks(f, opts())).toStrictEqual([removed]);
  });
});

describe("liveLinkEnd", () => {
  test("a 7-day link followed by a 10-minute one is the end of the 7-day link", () => {
    const f = folder({
      code: "new",
      links: [link(NOW + 7 * DAY), link(NOW + 10 * MIN)],
    });
    expect(liveLinkEnd(f, opts())).toBe(NOW + 7 * DAY);
  });
  test("no invite, or the code just turned off, gives undefined", () => {
    expect(liveLinkEnd(folder(), opts())).toBeUndefined();
    const f = folder({ code: "old", links: [link(NOW + DAY)] });
    expect(liveLinkEnd(f, opts())).toBeUndefined();
  });
  test("no link at all gives undefined", () => {
    expect(liveLinkEnd(folder({ code: "new" }), opts())).toBeUndefined();
  });
  test("only beforeRemove links gives undefined", () => {
    const f = folder({ code: "new", links: [link(NOW + DAY, { beforeRemove: true })] });
    expect(liveLinkEnd(f, opts())).toBeUndefined();
  });
  test("the link just made counts before the album lists it", () => {
    const f = folder({ code: "new", links: [link(NOW + 10 * MIN)] });
    const just = { expiresAt: NOW + 7 * DAY, code: "new" };
    expect(liveLinkEnd(f, opts(just))).toBe(NOW + 7 * DAY);
  });
  test("the link just made is not used for another folder, code, or when it has ended", () => {
    const f = folder({ code: "new" });
    expect(
      liveLinkEnd(f, opts({ expiresAt: NOW + DAY, code: "new", folderId: "f2" })),
    ).toBeUndefined();
    expect(liveLinkEnd(f, opts({ expiresAt: NOW + DAY, code: "other" }))).toBeUndefined();
    expect(liveLinkEnd(f, opts({ expiresAt: NOW, code: "new" }))).toBeUndefined();
  });
  test("the link just made is not used when a listed link with that end is beforeRemove", () => {
    const f = folder({ code: "new", links: [link(NOW + DAY, { beforeRemove: true })] });
    expect(liveLinkEnd(f, opts({ expiresAt: NOW + DAY, code: "new" }))).toBeUndefined();
  });
});

describe("inviteTop", () => {
  const f = folder({ code: "new", links: [link(NOW + 10 * MIN), link(NOW + 7 * DAY)] });
  test("a live link gives its end", () => {
    const only = folder({ code: "new", links: [link(NOW + DAY)] });
    expect(inviteTop(only, opts())).toStrictEqual({ kind: "live", endsAt: NOW + DAY });
  });
  test("the shorter link people have is shown while the longer one waits", () => {
    const sentBefore = { folderId: "f1", endsAt: NOW + 10 * MIN };
    expect(inviteTop(f, opts({ sentBefore }))).toStrictEqual({
      kind: "live",
      endsAt: NOW + 7 * DAY,
      sentBefore: NOW + 10 * MIN,
    });
  });
  test("the shorter link is not shown when it is not listed, is for another folder, or is not shorter", () => {
    const unlisted = { folderId: "f1", endsAt: NOW + 2 * DAY };
    expect(inviteTop(f, opts({ sentBefore: unlisted }))).toStrictEqual({
      kind: "live",
      endsAt: NOW + 7 * DAY,
    });
    const other = { folderId: "f2", endsAt: NOW + 10 * MIN };
    expect(inviteTop(f, opts({ sentBefore: other }))).toStrictEqual({
      kind: "live",
      endsAt: NOW + 7 * DAY,
    });
    const notShorter = { folderId: "f1", endsAt: NOW + 7 * DAY };
    expect(inviteTop(f, opts({ sentBefore: notShorter }))).toStrictEqual({
      kind: "live",
      endsAt: NOW + 7 * DAY,
    });
  });
  test("a link turned off a moment ago is not shown as sentBefore", () => {
    const off = folder({ code: "new", links: [link(NOW + 10 * MIN)] });
    const sentBefore = { folderId: "f1", endsAt: NOW + 10 * MIN };
    const gone = { folderId: "f1", why: "turnedOff" as const, endsAt: NOW + 10 * MIN };
    expect(inviteTop(off, opts({ sentBefore, gone }))).toStrictEqual({ kind: "turnedOff" });
    const longer = folder({
      code: "new",
      links: [link(NOW + 10 * MIN), link(NOW + 7 * DAY)],
    });
    expect(inviteTop(longer, opts({ sentBefore, gone }))).toStrictEqual({
      kind: "live",
      endsAt: NOW + 7 * DAY,
    });
  });
  test("a turned-off link for this folder gives turnedOff when nothing is live", () => {
    const gone = { folderId: "f1", why: "turnedOff" as const, endsAt: NOW + DAY };
    expect(inviteTop(folder({ code: "new" }), opts({ gone }))).toStrictEqual({ kind: "turnedOff" });
  });
  test("a turned-off link for another folder gives nothingSent", () => {
    const gone = { folderId: "f2", why: "turnedOff" as const };
    expect(inviteTop(folder({ code: "new" }), opts({ gone }))).toStrictEqual({
      kind: "nothingSent",
    });
  });
  test("a link that ran out gives ranOut with its end", () => {
    const gone = { folderId: "f1", why: "ranOut" as const, endsAt: NOW - MIN };
    expect(inviteTop(folder({ code: "new" }), opts({ gone }))).toStrictEqual({
      kind: "ranOut",
      endsAt: NOW - MIN,
    });
  });
  test("a ran-out link without an end, or for another folder, gives nothingSent", () => {
    const noEnd = { folderId: "f1", why: "ranOut" as const };
    expect(inviteTop(folder({ code: "new" }), opts({ gone: noEnd }))).toStrictEqual({
      kind: "nothingSent",
    });
    const other = { folderId: "f2", why: "ranOut" as const, endsAt: NOW - MIN };
    expect(inviteTop(folder({ code: "new" }), opts({ gone: other }))).toStrictEqual({
      kind: "nothingSent",
    });
  });
  test("only beforeRemove links give nothingSent", () => {
    const f2 = folder({ code: "new", links: [link(NOW + DAY, { beforeRemove: true })] });
    expect(inviteTop(f2, opts())).toStrictEqual({ kind: "nothingSent" });
  });
});

describe("longerTimes", () => {
  test("a 1-day link just made offers only 7 days", () => {
    expect(longerTimes(NOW + DAY, { now: NOW })).toStrictEqual(["7d"]);
  });
  test("a 7-day link just made offers nothing", () => {
    expect(longerTimes(NOW + 7 * DAY, { now: NOW })).toStrictEqual([]);
  });
  test("a 10-minute link just made offers 1 hour, 1 day and 7 days", () => {
    expect(longerTimes(NOW + 10 * MIN, { now: NOW })).toStrictEqual(["1h", "1d", "7d"]);
  });
  test("a 7-day link made a minute ago is not offered 7 days again", () => {
    expect(longerTimes(NOW - MIN + 7 * DAY, { now: NOW })).toStrictEqual([]);
  });
  test("a time is offered when it ends at least a tenth of its length later", () => {
    // 1 hour is 6 minutes longer than a link ending at 54 minutes; one millisecond less is not offered
    expect(longerTimes(NOW + 54 * MIN, { now: NOW })).toStrictEqual(["1h", "1d", "7d"]);
    expect(longerTimes(NOW + 54 * MIN + 1, { now: NOW })).toStrictEqual(["1d", "7d"]);
  });
});
