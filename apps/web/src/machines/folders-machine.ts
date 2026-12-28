import { Actor, event, state, type Snapshot, machine } from "@mantaq/core";
import type {
  AskSummary,
  DeletedAlbum,
  FolderSummary,
  KeepAllChange,
  OfferSummary,
  SyncStatus,
  LastCopiesShown,
} from "@justus/core";
import { gateway } from "../gateway";
import { fatalErrorOf, runInvoke, stateNameOf } from "./actor-utils";
import { statusSeen, syncActor, type SyncActor } from "./sync-machine";

/**
 * Folder management: the device's user name, its folder list, and the active
 * folder it is showing. Same actor pattern as the gallery/sync machines — the
 * context holds the in-flight create/rename targets the effects read.
 */

export const FOLDERS_STATES = [
  "albumsNotLoaded",
  "loadingAlbums",
  "showingAlbums",
  "creatingAlbum",
  "openingAlbum",
  "savingName",
  "archivingAlbum",
  "restoringAlbum",
  "leavingAlbum",
  "deletingAlbum",
  "dismissingDeletedNotice",
  "dismissingWhoLeft",
  "dismissingWhoJoined",
  "dismissingAdminChanged",
  "askingToAddPhotos",
  "settingKeepAll",
  "choosingComputer",
  "couldNotLoadAlbums",
  "couldNotCreateAlbum",
  "couldNotOpenAlbum",
  "couldNotSaveName",
  "couldNotChangeAlbum",
] as const;

const nameOf = stateNameOf(FOLDERS_STATES);

/** The folders UI's view model as a pure function of the actor snapshot; a
 * fatal message replaces the context error. */
export function foldersViewModel(s: Snapshot<FoldersContext>) {
  const state = nameOf(s);
  const fatal = fatalErrorOf(s);
  return {
    userName: s.context.userName,
    folders: s.context.folders,
    archived: s.context.archived,
    deleted: s.context.deleted,
    youLeft: s.context.youLeft,
    pendingChange: s.context.pendingChange,
    asks: s.context.asks,
    offers: s.context.offers,
    activeFolderId: s.context.activeId,
    state,
    busy:
      state === "creatingAlbum" ||
      state === "openingAlbum" ||
      state === "savingName" ||
      state === "archivingAlbum" ||
      state === "restoringAlbum" ||
      state === "leavingAlbum" ||
      state === "deletingAlbum" ||
      state === "dismissingDeletedNotice" ||
      state === "dismissingWhoLeft" ||
      state === "dismissingWhoJoined" ||
      state === "dismissingAdminChanged" ||
      state === "askingToAddPhotos" ||
      state === "settingKeepAll" ||
      state === "choosingComputer",
    /** The albums are listed and nothing is in flight: fine, or the last action failed. */
    settled:
      state === "showingAlbums" ||
      state === "couldNotCreateAlbum" ||
      state === "couldNotOpenAlbum" ||
      state === "couldNotSaveName" ||
      state === "couldNotChangeAlbum",
    /** The albums can be changed: settled, or a reload is in flight; the change is made from what is listed. */
    canChange:
      state === "showingAlbums" ||
      state === "couldNotCreateAlbum" ||
      state === "couldNotOpenAlbum" ||
      state === "couldNotSaveName" ||
      state === "couldNotChangeAlbum" ||
      state === "loadingAlbums",
    error: fatal?.message ?? s.context.error,
    fatal: fatal !== null,
  };
}

/** Albums have not been loaded yet. */
const albumsNotLoaded = state("albumsNotLoaded")();
/** The album list is loading. */
const loadingAlbums = state("loadingAlbums")();
/** The albums are listed and one is open. */
const showingAlbums = state("showingAlbums")();
/** A new album is being created. */
const creatingAlbum = state("creatingAlbum")();
/** The person is moving to another album. */
const openingAlbum = state("openingAlbum")();
/** The person's name is being changed. */
const savingName = state("savingName")();
/** The album is being hidden on this phone. */
const archivingAlbum = state("archivingAlbum")();
/** The album is being brought back from Archived. */
const restoringAlbum = state("restoringAlbum")();
/** The person confirmed Leave and the album is being removed from this phone. */
const leavingAlbum = state("leavingAlbum")();
/** The Admin confirmed Delete and the album is being removed for everyone. */
const deletingAlbum = state("deletingAlbum")();
/** The notice about a deleted album is being dismissed. */
const dismissingDeletedNotice = state("dismissingDeletedNotice")();
/** The line naming who left an album is being dismissed. */
const dismissingWhoLeft = state("dismissingWhoLeft")();
/** The line naming who joined an album is being dismissed. */
const dismissingWhoJoined = state("dismissingWhoJoined")();
/** The line naming who handed an album to whom is being dismissed. */
const dismissingAdminChanged = state("dismissingAdminChanged")();
/** A Viewer's ask to add photos is being saved on this phone; it reaches the Admin's phone when both are open. */
const askingToAddPhotos = state("askingToAddPhotos")();
/** The album's keep-everything setting (and its mobile data choice) is being saved on this phone. */
const settingKeepAll = state("settingKeepAll")();
/** The Admin's choice of the computer that takes requests while this phone is off is being saved. */
const choosingComputer = state("choosingComputer")();
/** The albums could not be loaded; the person can try again. */
const couldNotLoadAlbums = state("couldNotLoadAlbums")();

/** The album was not created; the album list shows why. */
const couldNotCreateAlbum = state("couldNotCreateAlbum")();
/** The other album did not open; the current one stays and the person sees why. */
const couldNotOpenAlbum = state("couldNotOpenAlbum")();
/** The new name was not saved; the old name stays and the person sees why. */
const couldNotSaveName = state("couldNotSaveName")();

/** The album did not change (archive, restore, leave, delete, dismiss or ask to add photos); it stays where it was and the context keeps what failed. */
const couldNotChangeAlbum = state("couldNotChangeAlbum")();

/** The app asks for the latest list of albums. */
const refresh = event("REFRESH")();
/** The album list arrived. */
const loaded = event("ALBUMS_LOADED")<{
  folders: FolderSummary[];
  asks: AskSummary[];
  offers: OfferSummary[];
  activeId: string | null;
  /** This device's name, "" before it has one. */
  userName?: string;
  archived?: FolderSummary[];
  deleted?: DeletedAlbum[];
}>();
/** The person archives an album on this phone. */
const archiveAlbum = event("ARCHIVE_ALBUM")<AlbumTarget>();
/** The person brings an archived album back. */
const restoreAlbum = event("RESTORE_ALBUM")<AlbumTarget>();
/** The person confirmed leaving an album. */
const leaveAlbum = event("LEAVE_ALBUM")<LeaveTarget>();
/** More photos of others may be only on this phone than the Leave sheet said, or that could not be checked; the album stays, and the person is asked again. */
const lastCopiesFound = event("LAST_COPIES_FOUND")<LastCopiesShown>();
/** The Admin confirmed deleting an album for everyone. */
const deleteAlbum = event("DELETE_ALBUM")<AlbumTarget>();
/** The person dismisses the notice about a deleted album. */
const dismissDeletedNotice = event("DISMISS_DELETED_NOTICE")<AlbumTarget>();
/** The Admin dismissed the line naming who left an album. */
const dismissWhoLeft = event("DISMISS_WHO_LEFT")<AlbumTarget>();
/** A member dismissed the line naming who joined an album. */
const dismissWhoJoined = event("DISMISS_WHO_JOINED")<AlbumTarget>();
/** A member dismissed the line naming who handed an album to whom. */
const dismissAdminChanged = event("DISMISS_ADMIN_CHANGED")<AlbumTarget>();
/** A Viewer asks the Admin to let them add photos. */
const askToAddPhotos = event("ASK_TO_ADD_PHOTOS")<AlbumTarget>();
/** The person turns keeping everything in an album on or off, or changes whether that also uses mobile data. */
const setKeepAll = event("SET_KEEP_ALL")<KeepAllTarget>();
/** The Admin turns "This is my computer" on or off on a person's sheet. */
const chooseComputer = event("CHOOSE_COMPUTER")<ComputerTarget>();
/** The person dismisses the line saying they left an album. */
const dismissYouLeft = event("DISMISS_YOU_LEFT")();
/** Archiving, restoring, leaving, deleting, dismissing or asking to add photos did not work. */
const albumChangeFailed = event("ALBUM_CHANGE_FAILED")<{ message: string; code?: string }>();
/** The album list could not be loaded. */
const loadFailed = event("LOAD_FAILED")<{ message: string }>();
/** The person names and creates a new album. */
const createFolder = event("CREATE_FOLDER")<{ name: string; kind?: "originals" }>();
/** The new album was created. */
const created = event("CREATED")<{ folder: FolderSummary }>();
/** The album could not be created. */
const createFailed = event("CREATE_FAILED")<{ message: string }>();
/** The person opens a different album. */
const setActive = event("SET_ACTIVE")<{ folderId: string }>();
/** The other album is now open. */
const switched = event("SWITCHED")<{ status: SyncStatus }>();
/** The other album could not be opened. */
const switchFailed = event("SWITCH_FAILED")<{ message: string }>();
/** The person changes the name others see. */
const setName = event("SET_NAME")<{ name: string }>();
/** The new name was saved. */
const nameSaved = event("NAME_SAVED")<{ name: string }>();
/** The new name could not be saved. */
const renameFailed = event("RENAME_FAILED")<{ message: string }>();
/** The person taps Try again after an error. */
const retry = event("RETRY")();
/** Another part of the app reports the name the backend holds for this device. */
export const nameSeen = event("NAME_SEEN")<{ name: string }>();

/** The new name was saved and should be shown everywhere. */
const renamed = event("RENAMED")<{ name: string }>();

type AlbumTarget = {
  folderId: string;
  name: string;
  removed?: true;
};
type LeaveTarget = AlbumTarget & LastCopiesShown;
type KeepAllTarget = AlbumTarget & KeepAllChange;
type ComputerTarget = {
  /** Whose computer takes requests in the albums this phone runs where they can add photos; null for nobody's. */
  identity: string | null;
  /** The person on the sheet, for the toast. */
  name: string;
};
type PlainChange =
  | "archive"
  | "restore"
  | "leave"
  | "delete"
  | "dismiss"
  | "dismissWhoLeft"
  | "dismissWhoJoined"
  | "dismissAdminChanged"
  | "askToAdd";
/** A change in flight or just finished: each kind carries exactly the data it needs. */
type AlbumChange =
  | (LeaveTarget & { kind: PlainChange })
  | (KeepAllTarget & { kind: "keepAll" })
  | (ComputerTarget & { kind: "computer" });

type FoldersContext = {
  /** The name others see; the backend holds it, so status and onboarding report it here. */
  userName: string;
  folders: FolderSummary[];
  asks: AskSummary[];
  offers: OfferSummary[];
  /** Albums archived on this phone. */
  archived: FolderSummary[];
  /** Albums the Admin deleted, until dismissed. */
  deleted: DeletedAlbum[];
  activeId: string | null;
  error: string | null;
  /** The error code of the last failed album change, so the toast can say why. */
  changeCode: string | undefined;
  pendingCreate: string | null;
  /** What the album being created holds; unset for smaller copies. */
  pendingKind?: "originals" | undefined;
  pendingActive: string | null;
  pendingName: string | null;
  /** The name was saved while the album list was loading, so the load was dropped and must run again. */
  reloadAfterName: boolean;
  /** The album this person left last, until dismissed or the next leave replaces it. */
  youLeft: AlbumTarget | undefined;
  /** How many photos of others may be only on this phone, or that it could not be checked, when that stopped the last leave. */
  lastCopies?: LastCopiesShown | undefined;
  /** The last archive, restore, leave, delete, dismiss, ask to add photos, keep-everything change or choice of a computer, kept after it ends so the screen can toast it. */
  pendingChange: AlbumChange | null;
};
type FoldersPort = Pick<
  typeof gateway,
  | "folders"
  | "createFolder"
  | "setActive"
  | "setName"
  | "archiveAlbum"
  | "restoreAlbum"
  | "leaveAlbum"
  | "deleteAlbum"
  | "dismissAlbumNotice"
  | "dismissWhoLeft"
  | "dismissWhoJoined"
  | "dismissAdminChanged"
  | "askToAddPhotos"
  | "setKeepAll"
  | "setHelper"
>;

/** The states where the album list is shown and the person can act on it. */
const settledStates = [
  showingAlbums,
  couldNotCreateAlbum,
  couldNotOpenAlbum,
  couldNotSaveName,
  couldNotChangeAlbum,
] as const;

/** A reload in flight does not stop the person acting on an album already listed. */
const actableStates = [...settledStates, loadingAlbums] as const;

const noPending = {
  lastCopies: undefined,
  changeCode: undefined,
  pendingCreate: null,
  pendingKind: undefined,
  pendingActive: null,
  pendingName: null,
  reloadAfterName: false,
  pendingChange: null,
};

const changeStates = [
  ["archive", archivingAlbum, archiveAlbum],
  ["restore", restoringAlbum, restoreAlbum],
  ["leave", leavingAlbum, leaveAlbum],
  ["delete", deletingAlbum, deleteAlbum],
  ["dismiss", dismissingDeletedNotice, dismissDeletedNotice],
  ["dismissWhoLeft", dismissingWhoLeft, dismissWhoLeft],
  ["dismissWhoJoined", dismissingWhoJoined, dismissWhoJoined],
  ["dismissAdminChanged", dismissingAdminChanged, dismissAdminChanged],
  ["askToAdd", askingToAddPhotos, askToAddPhotos],
  ["keepAll", settingKeepAll, setKeepAll],
  ["computer", choosingComputer, chooseComputer],
] as const;

type ChangeState = (typeof changeStates)[number][1];

function startChange<S extends ChangeState>(kind: PlainChange, inFlight: S) {
  return (
    e: { payload: AlbumTarget },
    opts: { context: { get(): FoldersContext; set(next: FoldersContext): void } },
  ) => {
    opts.context.set({
      ...opts.context.get(),
      ...noPending,
      error: null,
      pendingChange: { kind, ...e.payload },
    });
    return { state: inFlight };
  };
}

/** Starts the keep-everything change and keeps its isOn and mobileData with it. */
function startKeepAll(
  e: { payload: KeepAllTarget },
  opts: { context: { get(): FoldersContext; set(next: FoldersContext): void } },
) {
  opts.context.set({
    ...opts.context.get(),
    ...noPending,
    error: null,
    pendingChange: { kind: "keepAll", ...e.payload },
  });
  return { state: settingKeepAll };
}

/** Starts saving the choice; it stays in the context, so the switch shows it meanwhile. */
function startComputer(
  e: { payload: ComputerTarget },
  opts: { context: { get(): FoldersContext; set(next: FoldersContext): void } },
) {
  opts.context.set({
    ...opts.context.get(),
    ...noPending,
    error: null,
    pendingChange: { kind: "computer", ...e.payload },
  });
  return { state: choosingComputer };
}

function runChange(
  port: FoldersPort,
  {
    signal,
    emit,
    context,
    onLastCopies,
  }: {
    signal: AbortSignal;
    emit: (
      event: ReturnType<typeof loaded.create> | ReturnType<typeof albumChangeFailed.create>,
    ) => void;
    context: { get(): FoldersContext };
    /** The album was not left: the person has to be told this first. */
    onLastCopies?: (found: LastCopiesShown) => void;
  },
) {
  const pending = context.get().pendingChange;
  if (!pending) {
    emit(albumChangeFailed.create({ message: "no album to change" }));
    return;
  }
  const calls = {
    archive: port.archiveAlbum,
    restore: port.restoreAlbum,
    delete: port.deleteAlbum,
    dismiss: port.dismissAlbumNotice,
    dismissWhoLeft: port.dismissWhoLeft,
    dismissWhoJoined: port.dismissWhoJoined,
    dismissAdminChanged: port.dismissAdminChanged,
    askToAdd: port.askToAddPhotos,
  };
  function run(change: AlbumChange) {
    if (change.kind === "leave") {
      const { folderId, lastCopies, isUnchecked } = change;
      return port.leaveAlbum(folderId, { lastCopies, isUnchecked });
    }
    if (change.kind === "computer") return port.setHelper(change.identity);
    if (change.kind !== "keepAll") return calls[change.kind](change.folderId);
    const { folderId, isOn, mobileData, skipsBigVideos } = change;
    return port.setKeepAll({ folderId, isOn, mobileData, skipsBigVideos });
  }
  let code: string | undefined;
  const fail = (message: string) => emit(albumChangeFailed.create({ message, code }));
  return runInvoke(
    signal,
    async () => {
      const outcome = await run(pending);
      code = (outcome[0] as { code?: string } | null)?.code;
      return outcome;
    },
    (done) => {
      const { lastCopies, isUnchecked } = (done ?? {}) as LastCopiesShown;
      if (isUnchecked) return onLastCopies?.({ isUnchecked });
      if (lastCopies !== undefined) return onLastCopies?.({ lastCopies });
      void runInvoke(
        signal,
        () => port.folders(),
        (result) => {
          const r = result as {
            folders?: FolderSummary[];
            activeFolderId?: string;
            asks?: AskSummary[];
            offers?: OfferSummary[];
            archived?: FolderSummary[];
            deleted?: DeletedAlbum[];
          } | null;
          if (!r?.folders) return fail("albums returned no data");
          emit(
            loaded.create({
              folders: r.folders,
              asks: r.asks ?? [],
              offers: r.offers ?? [],
              activeId: r.activeFolderId ?? null,
              archived: r.archived ?? [],
              deleted: r.deleted ?? [],
            }),
          );
        },
        fail,
      );
    },
    fail,
  );
}

/** Album calls run through `gateway` so tests and the flow inspector can drive them. */
export const foldersMachine = machine("folders", {
  create: (options: { gateway?: FoldersPort }) => {
    const port = options.gateway ?? gateway;
    return Actor({
      inputs: [
        refresh,
        createFolder,
        setActive,
        setName,
        retry,
        nameSeen,
        archiveAlbum,
        setKeepAll,
        chooseComputer,
        restoreAlbum,
        leaveAlbum,
        deleteAlbum,
        dismissDeletedNotice,
        dismissWhoLeft,
        dismissWhoJoined,
        dismissAdminChanged,
        askToAddPhotos,
        dismissYouLeft,
      ],
      internal: [
        loaded,
        loadFailed,
        created,
        createFailed,
        switched,
        switchFailed,
        nameSaved,
        renameFailed,
        lastCopiesFound,
        albumChangeFailed,
      ],
      outputs: [statusSeen, renamed],
      states: [
        albumsNotLoaded,
        loadingAlbums,
        showingAlbums,
        creatingAlbum,
        openingAlbum,
        savingName,
        archivingAlbum,
        restoringAlbum,
        leavingAlbum,
        deletingAlbum,
        dismissingDeletedNotice,
        dismissingWhoLeft,
        dismissingWhoJoined,
        dismissingAdminChanged,
        askingToAddPhotos,
        settingKeepAll,
        choosingComputer,
        couldNotLoadAlbums,
        couldNotCreateAlbum,
        couldNotOpenAlbum,
        couldNotSaveName,
        couldNotChangeAlbum,
      ],
      initial: albumsNotLoaded,
      context: {
        userName: "",
        folders: [],
        asks: [],
        offers: [],
        archived: [],
        deleted: [],
        youLeft: undefined,
        activeId: null,
        error: null,
        ...noPending,
      } as FoldersContext,
      setup: (m) => {
        m.any()
          /** The backend reports this device's name: it becomes the name shown, in any state. */
          .on(nameSeen, {
            handler: (e, opts) => {
              opts.context.set({ ...opts.context.get(), userName: e.payload.name });
              return {};
            },
          })
          /** Dismissing the line about a left album works in any state and changes no state. */
          .on(dismissYouLeft, {
            handler: (_e, opts) => {
              opts.context.set({ ...opts.context.get(), youLeft: undefined });
              return {};
            },
          });
        m.state(albumsNotLoaded)
          /** First load of albums starts and any error is cleared. */
          .on(refresh, {
            to: [loadingAlbums],
            handler: (_e, opts) => {
              opts.context.set({ ...opts.context.get(), error: null });
              return { state: loadingAlbums };
            },
          });
        for (const at of settledStates) {
          m.state(at)
            /** Refreshing the albums starts a reload and clears any error. */
            .on(refresh, {
              to: [loadingAlbums],
              handler: (_e, opts) => {
                opts.context.set({ ...opts.context.get(), error: null });
                return { state: loadingAlbums };
              },
            });
        }
        m.state(couldNotLoadAlbums)
          /** After an error, refreshing starts a reload and clears the error. */
          .on(refresh, {
            to: [loadingAlbums],
            handler: (_e, opts) => {
              opts.context.set({ ...opts.context.get(), error: null });
              return { state: loadingAlbums };
            },
          })
          /** Try again after an error reloads the albums. */
          .on(retry, {
            to: [loadingAlbums],
            handler: (_e, opts) => {
              opts.context.set({ ...opts.context.get(), error: null });
              return { state: loadingAlbums };
            },
          });
        m.state(loadingAlbums)
          /** The albums are fetched from the app's storage. */
          .effect({
            name: "loadingAlbums",
            sends: [loaded, loadFailed],
            fn: ({ signal, emit }) => {
              return runInvoke(
                signal,
                () => port.folders(),
                (result) => {
                  const r = result as {
                    folders?: FolderSummary[];
                    activeFolderId?: string;
                    userName?: string;
                    asks?: AskSummary[];
                    offers?: OfferSummary[];
                    archived?: FolderSummary[];
                    deleted?: DeletedAlbum[];
                  } | null;
                  // `activeFolderId` may legitimately be null (a fresh device with no
                  // folder chosen yet) — only a missing folder list is a real load
                  // failure. Treating null as an error wedged first-run users on the
                  // error screen instead of the empty gallery.
                  if (!r?.folders) {
                    emit(loadFailed.create({ message: "albums returned no data" }));
                    return;
                  }
                  emit(
                    loaded.create({
                      folders: r.folders,
                      asks: r.asks ?? [],
                      offers: r.offers ?? [],
                      activeId: r.activeFolderId ?? null,
                      userName: r.userName,
                      archived: r.archived ?? [],
                      deleted: r.deleted ?? [],
                    }),
                  );
                },
                (message) => emit(loadFailed.create({ message })),
              );
            },
          })
          /** The albums are listed, with this device's name if it was not known, and the active album is marked; an empty first-run device with no album chosen is fine. */
          .on(loaded, {
            to: [showingAlbums, couldNotSaveName],
            handler: (e, opts) => {
              const before = opts.context.get();
              const nameFailed = before.reloadAfterName && before.error !== null;
              opts.context.set({
                ...before,
                folders: e.payload.folders,
                asks: e.payload.asks,
                offers: e.payload.offers,
                archived: e.payload.archived ?? [],
                deleted: e.payload.deleted ?? [],
                activeId: e.payload.activeId,
                // Only until it is known: a list asked for before a new name was saved would bring the old one back.
                userName: before.userName || (e.payload.userName ?? ""),
                reloadAfterName: false,
                error: nameFailed ? before.error : null,
              });
              return { state: nameFailed ? couldNotSaveName : showingAlbums };
            },
          })
          /** Loading failed: an error is shown with a way to try again. */
          .on(loadFailed, {
            to: [couldNotLoadAlbums],
            handler: (e, opts) => {
              opts.context.set({ ...opts.context.get(), error: e.payload.message });
              return { state: couldNotLoadAlbums };
            },
          });

        for (const at of settledStates) {
          m.state(at)
            /** The person starts creating an album; the screen shows it is busy. */
            .on(createFolder, {
              to: [creatingAlbum],
              handler: (e, opts) => {
                opts.context.set({
                  ...opts.context.get(),
                  ...noPending,
                  error: null,
                  pendingCreate: e.payload.name,
                  pendingKind: e.payload.kind,
                });
                return { state: creatingAlbum };
              },
            });
        }
        m.state(creatingAlbum)
          /** The new album is created. */
          .effect({
            name: "creatingAlbum",
            sends: [created, createFailed],
            fn: ({ signal, emit, context }) => {
              const { pendingCreate: name, pendingKind: kind } = context.get();
              if (!name) {
                emit(createFailed.create({ message: "no album name" }));
                return;
              }
              return runInvoke(
                signal,
                () => (kind ? port.createFolder(name, kind) : port.createFolder(name)),
                (result) =>
                  result
                    ? emit(created.create({ folder: (result as { folder: FolderSummary }).folder }))
                    : emit(createFailed.create({ message: "create returned no album" })),
                (message) => emit(createFailed.create({ message })),
              );
            },
          })
          /** The new album appears first in the list and is opened. */
          .on(created, {
            to: [showingAlbums],
            handler: (e, opts) => {
              const context = opts.context.get();
              opts.context.set({
                ...context,
                ...noPending,
                folders: [e.payload.folder, ...context.folders],
                activeId: e.payload.folder.id,
                error: null,
              });
              return { state: showingAlbums };
            },
          })
          /** Creating failed: the list is unchanged and the person sees why. */
          .on(createFailed, {
            to: [couldNotCreateAlbum],
            handler: (e, opts) => {
              opts.context.set({ ...opts.context.get(), ...noPending, error: e.payload.message });
              return { state: couldNotCreateAlbum };
            },
          });

        for (const at of settledStates) {
          m.state(at)
            /** The person picks another album; the screen shows it is busy. */
            .on(setActive, {
              to: [openingAlbum],
              handler: (e, opts) => {
                opts.context.set({
                  ...opts.context.get(),
                  ...noPending,
                  error: null,
                  pendingActive: e.payload.folderId,
                });
                return { state: openingAlbum };
              },
            });
        }
        m.state(openingAlbum)
          /** The chosen album is opened. */
          .effect({
            name: "openingAlbum",
            sends: [switched, switchFailed],
            fn: ({ signal, emit, context }) => {
              const folderId = context.get().pendingActive;
              if (!folderId) {
                emit(switchFailed.create({ message: "no album to switch to" }));
                return;
              }
              return runInvoke(
                signal,
                () => port.setActive(folderId),
                (result) =>
                  result
                    ? emit(switched.create({ status: result as SyncStatus }))
                    : emit(switchFailed.create({ message: "switch returned no status" })),
                (message) => emit(switchFailed.create({ message })),
              );
            },
          })
          /** The picked album is now open and the sync status follows it. */
          .on(switched, {
            to: [showingAlbums],
            handler: (e, opts) => {
              opts.context.set({
                ...opts.context.get(),
                ...noPending,
                activeId: e.payload.status.folder.id,
                error: null,
              });
              return {
                state: showingAlbums,
                emit: [statusSeen.create({ status: e.payload.status })],
              };
            },
          })
          /** Opening the album failed: the previous album stays open and the person sees why. */
          .on(switchFailed, {
            to: [couldNotOpenAlbum],
            handler: (e, opts) => {
              opts.context.set({ ...opts.context.get(), ...noPending, error: e.payload.message });
              return { state: couldNotOpenAlbum };
            },
          });

        for (const at of settledStates) {
          m.state(at)
            /** The person starts changing their name; the screen shows it is busy. */
            .on(setName, {
              to: [savingName],
              handler: (e, opts) => {
                opts.context.set({
                  ...opts.context.get(),
                  ...noPending,
                  error: null,
                  pendingName: e.payload.name,
                });
                return { state: savingName };
              },
            });
        }
        m.state(loadingAlbums)
          /** A Save pressed while the album list loads is kept; the list loads again once the name is saved. */
          .on(setName, {
            to: [savingName],
            handler: (e, opts) => {
              opts.context.set({
                ...opts.context.get(),
                ...noPending,
                error: null,
                pendingName: e.payload.name,
                reloadAfterName: true,
              });
              return { state: savingName };
            },
          });
        m.state(savingName)
          /** The new name is saved. */
          .effect({
            name: "savingName",
            sends: [nameSaved, renameFailed],
            fn: ({ signal, emit, context }) => {
              const name = context.get().pendingName;
              if (!name) {
                emit(renameFailed.create({ message: "no name given" }));
                return;
              }
              return runInvoke(
                signal,
                () => port.setName(name),
                (result) =>
                  result
                    ? emit(
                        nameSaved.create({
                          name: (result as { name?: string } | null)?.name ?? name,
                        }),
                      )
                    : emit(renameFailed.create({ message: "setName returned no data" })),
                (message) => emit(renameFailed.create({ message })),
              );
            },
          })
          /** The new name is saved and shown everywhere. */
          .on(nameSaved, {
            to: [showingAlbums, loadingAlbums],
            handler: (e, opts) => {
              const reload = opts.context.get().reloadAfterName;
              opts.context.set({
                ...opts.context.get(),
                ...noPending,
                userName: e.payload.name,
                error: null,
              });
              return {
                state: reload ? loadingAlbums : showingAlbums,
                emit: [renamed.create({ name: e.payload.name })],
              };
            },
          })
          /** Saving the name failed: the old name stays and the person sees why; a list load the Save interrupted runs again first. */
          .on(renameFailed, {
            to: [couldNotSaveName, loadingAlbums],
            handler: (e, opts) => {
              const reload = opts.context.get().reloadAfterName;
              opts.context.set({
                ...opts.context.get(),
                ...noPending,
                reloadAfterName: reload,
                error: e.payload.message,
              });
              return { state: reload ? loadingAlbums : couldNotSaveName };
            },
          });

        for (const at of actableStates) {
          m.state(at)
            /** The person archives an album; the screen shows it is busy. */
            .on(archiveAlbum, {
              to: [archivingAlbum],
              handler: startChange("archive", archivingAlbum),
            });
        }
        m.state(archivingAlbum)
          /** The change is made, then the lists are loaded again so every list is current. */
          .effect({
            name: "archivingAlbum",
            sends: [loaded, albumChangeFailed],
            fn: (args) => runChange(port, args),
          });
        for (const at of actableStates) {
          m.state(at)
            /** The person restores an archived album; the screen shows it is busy. */
            .on(restoreAlbum, {
              to: [restoringAlbum],
              handler: startChange("restore", restoringAlbum),
            });
        }
        m.state(restoringAlbum)
          /** The change is made, then the lists are loaded again so every list is current. */
          .effect({
            name: "restoringAlbum",
            sends: [loaded, albumChangeFailed],
            fn: (args) => runChange(port, args),
          });
        for (const at of actableStates) {
          m.state(at)
            /** The person leaves an album; the screen shows it is busy. */
            .on(leaveAlbum, {
              to: [leavingAlbum],
              handler: startChange("leave", leavingAlbum),
            });
        }
        m.state(leavingAlbum)
          /** The change is made, then the lists are loaded again so every list is current. */
          .effect({
            name: "leavingAlbum",
            sends: [loaded, lastCopiesFound, albumChangeFailed],
            fn: (args) =>
              runChange(port, {
                ...args,
                onLastCopies: (found) => args.emit(lastCopiesFound.create(found)),
              }),
          })
          /** The album is still here: the Leave sheet asks again, with the right number. */
          .on(lastCopiesFound, {
            to: [showingAlbums],
            handler: (e, opts) => {
              const lastCopies = e.payload;
              opts.context.set({ ...opts.context.get(), pendingChange: null, lastCopies });
              return { state: showingAlbums };
            },
          });
        for (const at of actableStates) {
          m.state(at)
            /** The Admin deletes an album; the screen shows it is busy. */
            .on(deleteAlbum, {
              to: [deletingAlbum],
              handler: startChange("delete", deletingAlbum),
            });
        }
        m.state(deletingAlbum)
          /** The change is made, then the lists are loaded again so every list is current. */
          .effect({
            name: "deletingAlbum",
            sends: [loaded, albumChangeFailed],
            fn: (args) => runChange(port, args),
          });
        for (const at of actableStates) {
          m.state(at)
            /** The person dismisses the deleted-album notice; the screen shows it is busy. */
            .on(dismissDeletedNotice, {
              to: [dismissingDeletedNotice],
              handler: startChange("dismiss", dismissingDeletedNotice),
            });
        }
        m.state(dismissingDeletedNotice)
          /** The change is made, then the lists are loaded again so every list is current. */
          .effect({
            name: "dismissingDeletedNotice",
            sends: [loaded, albumChangeFailed],
            fn: (args) => runChange(port, args),
          });
        for (const at of actableStates) {
          m.state(at)
            /** The Admin dismisses the line naming who left; the screen shows it is busy. */
            .on(dismissWhoLeft, {
              to: [dismissingWhoLeft],
              handler: startChange("dismissWhoLeft", dismissingWhoLeft),
            });
        }
        m.state(dismissingWhoLeft)
          /** The change is made, then the lists are loaded again so every list is current. */
          .effect({
            name: "dismissingWhoLeft",
            sends: [loaded, albumChangeFailed],
            fn: (args) => runChange(port, args),
          });
        for (const at of actableStates) {
          m.state(at)
            /** A member dismisses the line naming who joined; the screen shows it is busy. */
            .on(dismissWhoJoined, {
              to: [dismissingWhoJoined],
              handler: startChange("dismissWhoJoined", dismissingWhoJoined),
            });
        }
        m.state(dismissingWhoJoined)
          /** The change is made, then the lists are loaded again so every list is current. */
          .effect({
            name: "dismissingWhoJoined",
            sends: [loaded, albumChangeFailed],
            fn: (args) => runChange(port, args),
          });
        for (const at of actableStates) {
          m.state(at)
            /** A member dismisses the line naming who handed the album to whom; the screen shows it is busy. */
            .on(dismissAdminChanged, {
              to: [dismissingAdminChanged],
              handler: startChange("dismissAdminChanged", dismissingAdminChanged),
            });
        }
        m.state(dismissingAdminChanged)
          /** The change is made, then the lists are loaded again so every list is current. */
          .effect({
            name: "dismissingAdminChanged",
            sends: [loaded, albumChangeFailed],
            fn: (args) => runChange(port, args),
          });
        for (const at of actableStates) {
          m.state(at)
            /** A Viewer asks to add photos; the screen shows it is busy. */
            .on(askToAddPhotos, {
              to: [askingToAddPhotos],
              handler: startChange("askToAdd", askingToAddPhotos),
            });
        }
        m.state(askingToAddPhotos)
          /** The ask is saved, then the lists are loaded again so the album says it was asked. */
          .effect({
            name: "askingToAddPhotos",
            sends: [loaded, albumChangeFailed],
            fn: (args) => runChange(port, args),
          });
        for (const at of actableStates) {
          m.state(at)
            /** The person changes whether this phone keeps everything in the album; the screen shows it is busy. */
            .on(setKeepAll, { to: [settingKeepAll], handler: startKeepAll });
        }
        m.state(settingKeepAll)
          /** The setting is saved, then the lists are loaded again so the album shows it. */
          .effect({
            name: "settingKeepAll",
            sends: [loaded, albumChangeFailed],
            fn: (args) => runChange(port, args),
          });
        for (const at of actableStates) {
          m.state(at)
            /** The Admin picks the computer that takes requests while this phone is off, or none. */
            .on(chooseComputer, { to: [choosingComputer], handler: startComputer });
        }
        m.state(choosingComputer)
          /** The choice is saved, then the lists are loaded again so each album says who it is. */
          .effect({
            name: "choosingComputer",
            sends: [loaded, albumChangeFailed],
            fn: (args) => runChange(port, args),
          });
        for (const [, inFlight] of changeStates) {
          m.state(inFlight)
            /** The change is done and the lists are current. */
            .on(loaded, {
              to: [showingAlbums],
              handler: (e, opts) => {
                const before = opts.context.get();
                const left = before.pendingChange;
                opts.context.set({
                  ...before,
                  youLeft:
                    left?.kind === "leave" && !left.removed
                      ? { folderId: left.folderId, name: left.name }
                      : before.youLeft,
                  folders: e.payload.folders,
                  asks: e.payload.asks,
                  offers: e.payload.offers,
                  archived: e.payload.archived ?? [],
                  deleted: e.payload.deleted ?? [],
                  activeId: e.payload.activeId,
                  error: null,
                });
                return { state: showingAlbums };
              },
            })
            /** The change failed: the album stays where it was and the context keeps what failed. */
            .on(albumChangeFailed, {
              to: [couldNotChangeAlbum],
              handler: (e, opts) => {
                opts.context.set({
                  ...opts.context.get(),
                  error: e.payload.message,
                  changeCode: e.payload.code,
                });
                return { state: couldNotChangeAlbum };
              },
            });
        }
      },
    });
  },
});

export const foldersActor = foldersMachine.create();

export type FoldersActor = ReturnType<typeof foldersMachine.create>;

/** Folders and sync each own one value and tell the other when theirs moves:
 * a switched album gives sync its new status, and a status with a new name
 * gives folders that name. The name check keeps the two from echoing. */
export function wireFoldersToSync(folders: FoldersActor, sync: SyncActor): () => void {
  const offOutput = folders.on("output", {
    fn: (e) => {
      if (e.type === statusSeen.type) {
        sync.send(statusSeen.create({ status: (e.payload as { status: SyncStatus }).status }));
      }
    },
  });
  const offChange = sync.on("change", {
    fn: (snapshot) => {
      const name = snapshot.context.status?.name;
      if (name && name !== folders.snapshot().context.userName) {
        folders.send(nameSeen.create({ name }));
      }
    },
  });
  return () => {
    offOutput();
    offChange();
  };
}

wireFoldersToSync(foldersActor, syncActor);

export const folders = {
  state: () => nameOf(foldersActor.snapshot()),
  refresh: () => foldersActor.send(refresh.create()),
  create: (name: string, kind?: "originals") =>
    foldersActor.send(createFolder.create(kind ? { name, kind } : { name })),
  switchTo: (folderId: string) => foldersActor.send(setActive.create({ folderId })),
  rename: (name: string) => foldersActor.send(setName.create({ name })),
  retry: () => foldersActor.send(retry.create()),
  archive: (folderId: string, name: string) =>
    foldersActor.send(archiveAlbum.create({ folderId, name })),
  restore: (folderId: string, name: string) =>
    foldersActor.send(restoreAlbum.create({ folderId, name })),
  /** Resolves once the album was left or not. With an answer the album is still here: tell the person this and ask again. */
  async leave(change: LeaveTarget): Promise<LastCopiesShown | undefined> {
    foldersActor.send(leaveAlbum.create(change));
    await foldersActor.settled();
    return foldersActor.snapshot().context.lastCopies;
  },
  delete: (folderId: string, name: string) =>
    foldersActor.send(deleteAlbum.create({ folderId, name })),
  dismissYouLeft: () => foldersActor.send(dismissYouLeft.create()),
  dismissNotice: (folderId: string, name: string) =>
    foldersActor.send(dismissDeletedNotice.create({ folderId, name })),
  dismissWhoLeft: (folderId: string, name: string) =>
    foldersActor.send(dismissWhoLeft.create({ folderId, name })),
  dismissWhoJoined: (folderId: string, name: string) =>
    foldersActor.send(dismissWhoJoined.create({ folderId, name })),
  dismissAdminChanged: (folderId: string, name: string) =>
    foldersActor.send(dismissAdminChanged.create({ folderId, name })),
  askToAddPhotos: (folderId: string, name: string) =>
    foldersActor.send(askToAddPhotos.create({ folderId, name })),
  setKeepAll: (change: KeepAllChange, name: string) =>
    foldersActor.send(setKeepAll.create({ ...change, name })),
  chooseComputer: (choice: ComputerTarget) => foldersActor.send(chooseComputer.create(choice)),
};
