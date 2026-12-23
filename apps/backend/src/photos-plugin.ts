import { answerList, createListPages } from "./photos/list-page";
import { CoreError, definePlugin, ok, type PluginContext } from "@ekrooh/bare/core";
import { checkPhotoResult, photoSpecs } from "@justus/core";
import { isStillPicture, PhotoError, type PhotoStore } from "./photo-store";

/** The refusal for a still picture that came without its shareable copy. */
function refusedUnshared(): [CoreError, null] {
  return [
    new CoreError(PhotoError.UNSUPPORTED_FORMAT, "A photo must come with its shareable copy"),
    null,
  ];
}

// Mirror the upload route's cap (upload-route.ts MAX_UPLOAD_BYTES): the in-band
// add path writes the payload to a temp file and then reads it fully into
// memory, so an unbounded picker payload is a memory/disk DoS. The native
// picker path (`args.path`) is already a file on the device and is not capped.
const MAX_INBAND_ADD_BYTES = 50 * 1024 * 1024;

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
      add: async (args, context: PluginContext) => {
        // Two add flows share one invoke: a host-picked file already on disk
        // (`path`), or bytes uploaded in-band as the invoke payload from the
        // browser multi-file picker (`name` + payload).
        // A host that encoded the shared copies passes them alongside.
        // A still picture is shared only with its copy: without `thumb` the path
        // is the raw original, so it is refused and its staged file removed.
        const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
        const name = str(args.name);
        if (args.path) {
          if (!str(args.thumb) && isStillPicture(name ?? args.path)) {
            deps.store.discardStaged(args.path);
            return refusedUnshared();
          }
          return deps.store.add(args.path, args.name, args.folderId, {
            thumb: str(args.thumb),
            original: str(args.original),
            takenAt: str(args.takenAt),
          });
        }
        const payload = context?.payload;
        // No app code sends photos this way any more: they add by path and the
        // copy (see the shared-copy checks). Kept for the browser picker's bytes.
        if (payload && payload.byteLength > 0) {
          if (payload.byteLength > MAX_INBAND_ADD_BYTES) {
            return errResult(new Error("photos.add payload exceeds size limit"));
          }
          const name =
            typeof args.name === "string" && args.name.trim()
              ? args.name
              : `photo-${Date.now()}.jpg`;
          return deps.store.addBytes(name, payload, args.folderId);
        }
        return errResult(new Error("photos.add needs a path or file bytes"));
      },
      addVideo: async (args) => {
        const { path, poster, quality, folderId, jobId, ...source } = args;
        return deps.store.addVideo({ path, poster, quality, folderId, jobId, source });
      },
      cancelAddVideo: async (args) =>
        ok({ cancelled: await deps.store.cancelAddVideo(args.jobId) }),
      remove: async (args) => deps.store.remove(args.id, args.folderId),
      join: async (args) => deps.store.join(args.key, args.name),
      enroll: async (args) => deps.store.enroll(args.key, args.name),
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
        }),
      createFolder: async (args) => deps.store.createFolder(args.name),
      setActive: async (args) => deps.store.setActive(args.folderId),
      setName: async (args) => deps.store.setName(args.name),
      requests: async () => {
        try {
          return [null, await deps.store.requests()];
        } catch (e) {
          return errResult(e);
        }
      },
      makeMember: async (args) => deps.store.makeMember(args.folderId, args.memberKey),
      makeViewer: async (args) => deps.store.makeViewer(args.folderId, args.memberKey),
      handOver: async (args) => deps.store.handOver(args.folderId, args.memberKey),
      stayAdmin: async (args) => deps.store.stayAdmin(args.folderId),
      removeMember: async (args) => deps.store.removeMember(args.folderId, args.memberKey),
      report: async (args) => deps.store.report(args),
      flags: async (args) => deps.store.flags(args),
      dismissFlag: async (args) => deps.store.dismissFlag(args),
      respond: async (args) =>
        // `shown` is always passed: an answer from the app without an identity is checked, not trusted.
        deps.store.respond(args.folderId, args.requesterKey, args.approve, args.role, {
          askedBy: args.askedBy,
        }),
      turnOffInvite: async (args) => deps.store.turnOffInvite(args.folderId),
      saveInviteLink: async (args) => deps.store.saveInviteLink(args.folderId, args.expiresAt),
      endInviteLink: async (args) => deps.store.endInviteLink(args.folderId, args.endsAt),
      takeBackOffer: async (args) => deps.store.takeBackOffer(args.folderId, args.identity),
      declineOffer: (args) => deps.store.declineOffer(args.code, args.owner),
      clearDeclinedFriend: (args) => deps.store.clearDeclinedFriend(args.folderId, args.identity),
      offerAlbum: async (args) => deps.store.offerAlbum(args.folderId, args.identity, args.role),
      joinOffer: async (args) => deps.store.joinOffer(args.code, args.owner),
      archiveAlbum: async (args) => deps.store.archiveAlbum(args.folderId),
      restoreAlbum: async (args) => deps.store.restoreAlbum(args.folderId),
      deleteAlbum: async (args) => deps.store.deleteAlbum(args.folderId),
      leaveAlbum: async (args) => deps.store.leaveAlbum(args.folderId),
      dismissAlbumNotice: async (args) => deps.store.dismissAlbumNotice(args.folderId),
      dismissWhoJoined: async (args) => deps.store.dismissWhoJoined(args.folderId),
      dismissAdminChanged: async (args) => deps.store.dismissAdminChanged(args.folderId),
      dismissWhoLeft: async (args) => deps.store.dismissWhoLeft(args.folderId),
      askToAddPhotos: async (args) => deps.store.askToAddPhotos(args.folderId),
      putAskAway: (args) => deps.store.putAskAway(args.folderId, args.memberKey, args.askedAt),
      dismissDeclinedAsk: async (args) => deps.store.dismissDeclinedAsk(args.code),
      cancelAsk: async (args) => deps.store.cancelAsk(args.code),
      linkTurnedOff: async (args) => deps.store.linkTurnedOff(args.code, args.owner),
    }),
  });
}
