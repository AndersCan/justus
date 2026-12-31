import { answerList, createListPages } from "./photos/list-page";
import { CoreError, definePlugin, ok } from "@ekrooh/bare/core";
import { checkPhotoResult, photoSpecs, type ShownFormat } from "@justus/core";
import { PhotoError, type PhotoStore } from "./photo-store";

/** A pick of one photo stages the original, its shared copy and its thumbnail. */
const MOST_STAGED_FILES = 3;

/** The refusal for a photo that came without its shareable copy. */
function refusedUnshared(): [CoreError, null] {
  return [
    new CoreError(PhotoError.UNSUPPORTED_FORMAT, "A photo must come with its shareable copy"),
    null,
  ];
}

/** The refusal for a setting that is no plain yes or no. */
function refusedSetting(name: string): [CoreError, null] {
  return errResult(new Error(`${name} must be true or false`));
}

const SHOWN_FORMATS: readonly ShownFormat[] = ["jpeg", "heic", "png", "webp"];

function errResult(error: unknown): [CoreError, null] {
  const message = error instanceof Error ? error.message : String(error);
  return [new CoreError("PLUGIN_ERROR", message), null];
}

/** Wraps an invoke handler so its result is checked against the shared
 * backend/web contract (`@justus/core` contract.ts). A violation becomes a
 * PLUGIN_ERROR naming the field, so drift fails loudly where it starts.
 * Off in production (`checkContract` unset): walking every photo of a large
 * `list` on every call is not free on a phone, and the web layer validates
 * on receipt anyway. Dev mode and tests turn it on. */
function checked<A extends unknown[]>(
  name: string,
  on: boolean | undefined,
  fn: (...a: A) => unknown,
) {
  if (!on) return fn;
  return async (...a: A) => {
    const out = (await fn(...a)) as [unknown, unknown];
    if (out[0]) return out;
    const message = checkPhotoResult(name, out[1]);
    return message ? errResult(new Error(message)) : out;
  };
}

/** The `justus.photos` plugin — the worklet surface the web layer calls. */
export function createPhotosPlugin(deps: { store: PhotoStore; checkContract?: boolean }) {
  const listPages = createListPages();
  const wrap = <T extends Record<string, (...a: never[]) => unknown>>(handlers: T): T =>
    Object.fromEntries(
      Object.entries(handlers).map(([key, fn]) => [
        key,
        checked(`photos.${key}`, deps.checkContract, fn as never),
      ]),
    ) as T;
  return definePlugin("justus.photos", photoSpecs, {
    capabilities: ["photos"],
    invoke: wrap({
      list: (args) =>
        answerList(args, { pages: listPages, read: (all) => deps.store.list({ all }) }).catch(
          errResult,
        ),
      add: async (args) => {
        // Without `thumb` the file is the original, with the place it was taken in it, whatever its name says.
        const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
        const thumb = str(args.thumb);
        if (!args.path || !thumb) {
          if (args.path) deps.store.discardStaged(args.path);
          return refusedUnshared();
        }
        return deps.store.add(args.path, args.name, args.folderId, {
          thumb,
          original: str(args.original),
          takenAt: str(args.takenAt),
        });
      },
      addOriginal: async (args) => {
        if (args.path && args.folderId) return deps.store.addOriginal(args);
        if (args.path) deps.store.discardStaged(args.path);
        if (args.thumb) deps.store.discardStaged(args.thumb);
        return [new CoreError(PhotoError.FOLDER_NOT_FOUND, "An original needs its album"), null];
      },
      addVideo: async (args) => {
        const { path, poster, quality, folderId, jobId, ...source } = args;
        return deps.store.addVideo({ path, poster, quality, folderId, jobId, source });
      },
      cancelAddVideo: async (args) =>
        ok({ cancelled: await deps.store.cancelAddVideo(args.jobId) }),
      remove: async (args) => deps.store.remove(args.id, args.folderId),
      copyTo: async ({ id, ...albums }) => deps.store.copyTo(id, albums),
      copyOut: ({ id, ...share }) => deps.store.copyOut(id, share),
      cancelCopyOut: async ({ batch }) => ok({ cancelled: await deps.store.cancelCopyOut(batch) }),
      saveOut: (args) => deps.store.saveOut(args),
      join: async (args) => deps.store.join(args.key, args.name),
      enroll: async (args) => deps.store.enroll(args.key),
      status: async () => {
        try {
          return [null, await deps.store.status()];
        } catch (e) {
          return errResult(e);
        }
      },
      folders: async () => {
        try {
          return [null, await deps.store.folders()];
        } catch (e) {
          return errResult(e);
        }
      },
      ask: async (args) =>
        deps.store.ask({
          code: args.code,
          owner: args.owner,
          linkEnd: args.linkEnd,
          linkProtocol: args.linkProtocol,
          linkAlbum: args.linkAlbum,
          keepAll: args.keepAll,
        }),
      createFolder: async (args) =>
        args.kind === undefined
          ? deps.store.createFolder(args.name)
          : deps.store.createFolder(args.name, { kind: args.kind }),
      setActive: async (args) => deps.store.setActive(args.folderId),
      setName: async (args) => deps.store.setName(args.name),
      pictures: () => deps.store.pictures().then(ok, errResult),
      setPicture: (args) => deps.store.setPicture(args.picture),
      readStaged: (args) => deps.store.readStaged(args.path),
      discardStaged: (args) => {
        const sent: unknown[] = Array.isArray(args.paths) ? args.paths : [];
        const paths = sent.filter((path) => typeof path === "string");
        for (const path of paths.slice(0, MOST_STAGED_FILES)) deps.store.discardStaged(path);
        return ok({});
      },
      requests: async () => {
        try {
          return [null, await deps.store.requests()];
        } catch (e) {
          return errResult(e);
        }
      },
      makeMember: async (args) => deps.store.makeMember(args.folderId, args.memberKey),
      makeViewer: async (args) => deps.store.makeViewer(args.folderId, args.memberKey),
      setSharing: async ({ folderId, memberKey, isOn }) => {
        if (typeof isOn !== "boolean") return refusedSetting("isOn");
        return deps.store.setSharing({ folderId, memberKey, isOn });
      },
      removeMember: async (args) => deps.store.removeMember(args.folderId, args.memberKey),
      report: async (args) => deps.store.report(args),
      flags: async (args) => deps.store.flags(args),
      dismissFlag: async (args) => deps.store.dismissFlag(args),
      respond: async ({ folderId, requesterKey, approve, role, askedBy, isSharingOff, asked }) => {
        if (isSharingOff !== undefined && typeof isSharingOff !== "boolean") {
          return refusedSetting("isSharingOff");
        }
        // `shown` is always passed: an answer from the app without an identity is checked, not trusted.
        const shown = { askedBy, isSharingOff, asked };
        return deps.store.respond(folderId, requesterKey, approve, role, shown);
      },
      turnOffInvite: async (args) => deps.store.turnOffInvite(args.folderId),
      setHelper: (args) => deps.store.setHelper({ identity: args.identity }),
      saveInviteLink: async (args) => deps.store.saveInviteLink(args.folderId, args.expiresAt),
      endInviteLink: async (args) => deps.store.endInviteLink(args.folderId, args.endsAt),
      takeBackOffer: async (args) => deps.store.takeBackOffer(args.folderId, args.identity),
      declineOffer: (args) => deps.store.declineOffer(args.code, args.owner),
      clearDeclinedFriend: (args) => deps.store.clearDeclinedFriend(args.folderId, args.identity),
      offerAlbum: async (args) => deps.store.offerAlbum(args.folderId, args.identity, args.role),
      joinOffer: async (args) => deps.store.joinOffer(args.code, args.owner),
      archiveAlbum: async (args) => deps.store.archiveAlbum(args.folderId),
      restoreAlbum: async (args) => deps.store.restoreAlbum(args.folderId),
      setKeepAll: async (args) => deps.store.setKeepAll(args),
      downloadFirst: (args) => deps.store.downloadFirst(args),
      setCover: (args) => deps.store.setCover(args),
      setNetwork: async (args) => deps.store.setNetwork(args),
      setShownFormats: async (args) => {
        const sent: readonly unknown[] = Array.isArray(args.formats) ? args.formats : [];
        return deps.store.setShownFormats(SHOWN_FORMATS.filter((format) => sent.includes(format)));
      },
      storage: async () => deps.store.storage(),
      clearSpace: async (args) => deps.store.clearSpace(args),
      deleteAlbum: async (args) => deps.store.deleteAlbum(args.folderId),
      leaveAlbum: async ({ folderId, lastCopies, isUnchecked }) =>
        deps.store.leaveAlbum(folderId, { lastCopies, isUnchecked }),
      dismissAlbumNotice: async (args) => deps.store.dismissAlbumNotice(args.folderId),
      dismissWhoJoined: async (args) => deps.store.dismissWhoJoined(args.folderId),
      dismissWhoLeft: async (args) => deps.store.dismissWhoLeft(args.folderId),
      askToAddPhotos: async (args) => deps.store.askToAddPhotos(args.folderId),
      putAskAway: (args) => deps.store.putAskAway(args.folderId, args.memberKey, args.askedAt),
      dismissDeclinedAsk: async (args) => deps.store.dismissDeclinedAsk(args.code),
      cancelAsk: async (args) => deps.store.cancelAsk(args.code),
      linkTurnedOff: async (args) => deps.store.linkTurnedOff(args.code, args.owner),
    }),
  });
}
