import { Actor, event, state, type Snapshot, machine } from "@mantaq/core";
import type {
  AskSummary,
  DeletedAlbum,
  FolderSummary,
  KeepAllChange,
  OfferSummary,
  SyncStatus,
  LastCopiesShown,
  SetCoverArgs,
} from "@justus/core";
import { gateway } from "../gateway";
import { askBackend, fatalErrorOf, type Reply, stateNameOf, type Why } from "./actor-utils";
import { statusSeen, syncActor, type SyncActor } from "./sync-machine";

/**
 * Folder management: the device's user name, its folder list, and the active
 * folder it is showing. Same actor pattern as the gallery/sync machines: each
 * state in flight carries what its effect needs.
 */

export const FOLDERS_STATES = [
  "albumsNotLoaded",
  "loadingAlbums",
  "showingAlbums",
  "creatingAlbum",
  "openingAlbum",
  "savingName",
  "changingAlbum",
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
  const settled =
    state === "showingAlbums" ||
    state === "couldNotCreateAlbum" ||
    state === "couldNotOpenAlbum" ||
    state === "couldNotSaveName" ||
    state === "couldNotChangeAlbum";
  return {
    userName: s.context.userName,
    folders: s.context.folders,
    archived: s.context.archived,
    deleted: s.context.deleted,
    pendingChange: s.context.pendingChange,
    asks: s.context.asks,
    offers: s.context.offers,
    activeFolderId: s.context.activeId,
    state,
    busy:
      state === "creatingAlbum" ||
      state === "openingAlbum" ||
      state === "savingName" ||
      state === "changingAlbum",
    /** The albums are listed and nothing is in flight: fine, or the last action failed. */
    settled,
    /** The albums can be changed: settled, or a reload is in flight; the change is made from what is listed. */
    canChange: settled || state === "loadingAlbums",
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
const creatingAlbum = state("creatingAlbum")<NewAlbum>();
/** The person is moving to another album. */
const openingAlbum = state("openingAlbum")<{ folderId: string }>();
/** The person's name is being changed. */
const savingName = state("savingName")<{ name: string }>();
/** One change is being saved, and then the lists are loaded again: the album is archived, restored, left or deleted, a notice about it is dismissed, a Viewer asks to add photos, or a setting of it is saved. */
const changingAlbum = state("changingAlbum")<AlbumChange>();
/** The albums could not be loaded; the person can try again. */
const couldNotLoadAlbums = state("couldNotLoadAlbums")();

/** The album was not created; the album list shows why. */
const couldNotCreateAlbum = state("couldNotCreateAlbum")();
/** The other album did not open; the current one stays and the person sees why. */
const couldNotOpenAlbum = state("couldNotOpenAlbum")();
/** The new name was not saved; the old name stays and the person sees why. */
const couldNotSaveName = state("couldNotSaveName")();

/** The change was not saved: the album stays where it was and the context keeps what failed. */
const couldNotChangeAlbum = state("couldNotChangeAlbum")();

/** The app asks for the latest list of albums, or the person taps Try again after an error. */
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
/** The person changes an album or a setting of it, or confirmed doing so; `kind` says which change. */
const changeAlbum = event("CHANGE_ALBUM")<AlbumChange>();
/** More photos of others may be only on this phone than the Leave sheet said, or that could not be checked; the album stays, and the person is asked again. */
const lastCopiesFound = event("LAST_COPIES_FOUND")<LastCopiesShown>();
/** The change was not saved, or the lists could not be loaded after it. */
const albumChangeFailed = event("ALBUM_CHANGE_FAILED")<Why>();
/** The album list could not be loaded. */
const loadFailed = event("LOAD_FAILED")<{ message: string }>();
/** The person names and creates a new album. */
const createFolder = event("CREATE_FOLDER")<NewAlbum>();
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
/** Another part of the app reports the name the backend holds for this device. */
export const nameSeen = event("NAME_SEEN")<{ name: string }>();

/** The new name was saved and should be shown everywhere. */
const renamed = event("RENAMED")<{ name: string }>();

/** `kind` is what the album holds; unset for smaller copies. */
type NewAlbum = { name: string; kind?: "originals" };
type AlbumTarget = {
  folderId: string;
  name: string;
};
/** `removed`: the Admin removed this person before, so only the copy on this phone goes. */
type LeaveTarget = AlbumTarget & LastCopiesShown & { removed?: true };
type ComputerTarget = {
  /** Whose computer takes requests in the albums this phone runs where they can add photos; null for nobody's. */
  identity: string | null;
  /** The person on the sheet, for the toast. */
  name: string;
};
/** Several albums are kept in full, or no longer, with one tap. `name` is what the person tapped. */
type KeepEachTarget = Pick<KeepAllChange, "isOn" | "mobileData"> & {
  folderIds: readonly string[];
  name: string;
};
/** The backend call of each change that needs only the album. */
const PLAIN_CALLS = {
  archive: "archiveAlbum",
  restore: "restoreAlbum",
  delete: "deleteAlbum",
  dismiss: "dismissAlbumNotice",
  dismissWhoLeft: "dismissWhoLeft",
  dismissWhoJoined: "dismissWhoJoined",
  askToAdd: "askToAddPhotos",
} as const;
/** One change: each kind carries exactly the data it needs. */
type AlbumChange =
  | (AlbumTarget & { kind: keyof typeof PLAIN_CALLS })
  | (LeaveTarget & { kind: "leave" })
  | (AlbumTarget & KeepAllChange & { kind: "keepAll" })
  | (KeepEachTarget & { kind: "keepEach" })
  | (AlbumTarget & SetCoverArgs & { kind: "cover" })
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
  changeCode: string;
  /** The name was saved while the album list was loading, so the load was dropped and must run again. */
  reloadAfterName: boolean;
  /** How many photos of others may be only on this phone, or that it could not be checked, when that stopped the last leave. */
  lastCopies?: LastCopiesShown | undefined;
  /** The change being made, kept after it ends so the screen can toast it. */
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
  | "askToAddPhotos"
  | "setKeepAll"
  | "setHelper"
  | "setCover"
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

/** What an action leaves in the context, cleared when the next one starts. */
const cleanSlate = {
  error: null,
  lastCopies: undefined,
  changeCode: "",
  reloadAfterName: false,
  pendingChange: null,
};

/** One album after the other; the first that fails ends it, and the ones before stay changed. */
async function keepEach(port: FoldersPort, target: KeepEachTarget): Promise<Reply<object>> {
  const { folderIds, isOn, mobileData } = target;
  for (const folderId of folderIds) {
    const reply = await port.setKeepAll({ folderId, isOn, mobileData });
    if (reply[0]) return reply;
  }
  return [null, {}];
}

/** Makes one change. */
function callFor(port: FoldersPort, change: AlbumChange): Promise<Reply<object>> {
  if (change.kind === "leave") {
    const { folderId, lastCopies, isUnchecked } = change;
    return port.leaveAlbum(folderId, { lastCopies, isUnchecked });
  }
  if (change.kind === "keepAll") {
    const { folderId, isOn, mobileData, skipsBigVideos, videosFirst } = change;
    return port.setKeepAll({ folderId, isOn, mobileData, skipsBigVideos, videosFirst });
  }
  if (change.kind === "keepEach") return keepEach(port, change);
  if (change.kind === "cover") {
    const { folderId, cover } = change;
    return port.setCover({ folderId, cover });
  }
  if (change.kind === "computer") return port.setHelper(change.identity);
  return port[PLAIN_CALLS[change.kind]](change.folderId);
}

type AlbumLists = Awaited<ReturnType<FoldersPort["folders"]>>[1];
type Listed = ReturnType<typeof loaded.create>;
type LastCopies = ReturnType<typeof lastCopiesFound.create>;

const NO_LISTS = { message: "albums returned no data" };

/**
 * The lists as the event they become; undefined when the answer holds none. A missing `activeFolderId` is fine: a
 * fresh device has no album chosen yet.
 */
function listedFrom(answer: AlbumLists): Listed | undefined {
  if (!answer?.folders) return undefined;
  return loaded.create({
    folders: answer.folders,
    asks: answer.asks ?? [],
    offers: answer.offers ?? [],
    activeId: answer.activeFolderId ?? null,
    userName: answer.userName,
    archived: answer.archived ?? [],
    deleted: answer.deleted ?? [],
  });
}

/** Makes the change, then asks for the lists again so every list is current. A leave can stop first: the person has to be told about last copies. */
async function changeAndList(
  port: FoldersPort,
  change: AlbumChange,
): Promise<Reply<Listed | LastCopies>> {
  const [error, result] = await callFor(port, change);
  if (error) return [error, undefined];
  const { lastCopies, isUnchecked }: LastCopiesShown = result;
  if (isUnchecked) return [undefined, lastCopiesFound.create({ isUnchecked })];
  if (lastCopies !== undefined) return [undefined, lastCopiesFound.create({ lastCopies })];
  const [listError, answer] = await port.folders();
  if (listError) return [listError, undefined];
  const listed = listedFrom(answer);
  return listed ? [undefined, listed] : [NO_LISTS, undefined];
}

/** Album calls run through `gateway` so tests and the flow inspector can drive them. */
export const foldersMachine = machine("folders", {
  create: (options: { gateway?: FoldersPort }) => {
    const port = options.gateway ?? gateway;
    return Actor({
      inputs: [refresh, createFolder, setActive, setName, nameSeen, changeAlbum],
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
        changingAlbum,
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
        activeId: null,
        ...cleanSlate,
      } as FoldersContext,
      setup: (m) => {
        m.any()
          /** The backend reports this device's name: it becomes the name shown, in any state. */
          .on(nameSeen, {
            handler: (e, opts) => {
              opts.context.set({ ...opts.context.get(), userName: e.payload.name });
              return {};
            },
          });
        for (const at of [albumsNotLoaded, ...settledStates, couldNotLoadAlbums]) {
          m.state(at)
            /** The albums load, for the first time, again or after an error, and any error is cleared. */
            .on(refresh, {
              to: [loadingAlbums],
              handler: (_e, opts) => {
                opts.context.set({ ...opts.context.get(), error: null });
                return { state: loadingAlbums };
              },
            });
        }
        m.state(loadingAlbums)
          /** The albums are fetched from the app's storage. */
          .effect({
            name: "loadingAlbums",
            sends: [loaded, loadFailed],
            fn: (input) =>
              askBackend(input, {
                ask: () => port.folders(),
                done: (answer) => listedFrom(answer) ?? loadFailed.create(NO_LISTS),
                failed: ({ message }) => loadFailed.create({ message }),
              }),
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
                opts.context.set({ ...opts.context.get(), ...cleanSlate });
                return { state: creatingAlbum.create(e.payload) };
              },
            });
        }
        m.state(creatingAlbum)
          /** The new album is created. */
          .effect({
            name: "creatingAlbum",
            sends: [created, createFailed],
            fn: (input) => {
              const { name, kind } = input.state.payload;
              return askBackend(input, {
                ask: () => (kind ? port.createFolder(name, kind) : port.createFolder(name)),
                done: (result) =>
                  result
                    ? created.create({ folder: result.folder })
                    : createFailed.create({ message: "create returned no album" }),
                failed: ({ message }) => createFailed.create({ message }),
              });
            },
          })
          /** The new album appears first in the list and is opened. */
          .on(created, {
            to: [showingAlbums],
            handler: (e, opts) => {
              const context = opts.context.get();
              opts.context.set({
                ...context,
                ...cleanSlate,
                folders: [e.payload.folder, ...context.folders],
                activeId: e.payload.folder.id,
              });
              return { state: showingAlbums };
            },
          })
          /** Creating failed: the list is unchanged and the person sees why. */
          .on(createFailed, {
            to: [couldNotCreateAlbum],
            handler: (e, opts) => {
              opts.context.set({ ...opts.context.get(), ...cleanSlate, error: e.payload.message });
              return { state: couldNotCreateAlbum };
            },
          });

        for (const at of settledStates) {
          m.state(at)
            /** The person picks another album; the screen shows it is busy. */
            .on(setActive, {
              to: [openingAlbum],
              handler: (e, opts) => {
                opts.context.set({ ...opts.context.get(), ...cleanSlate });
                return { state: openingAlbum.create(e.payload) };
              },
            });
        }
        m.state(openingAlbum)
          /** The chosen album is opened. */
          .effect({
            name: "openingAlbum",
            sends: [switched, switchFailed],
            fn: (input) =>
              askBackend(input, {
                ask: () => port.setActive(input.state.payload.folderId),
                done: (status) =>
                  status
                    ? switched.create({ status })
                    : switchFailed.create({ message: "switch returned no status" }),
                failed: ({ message }) => switchFailed.create({ message }),
              }),
          })
          /** The picked album is now open and the sync status follows it. */
          .on(switched, {
            to: [showingAlbums],
            handler: (e, opts) => {
              opts.context.set({
                ...opts.context.get(),
                ...cleanSlate,
                activeId: e.payload.status.folder.id,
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
              opts.context.set({ ...opts.context.get(), ...cleanSlate, error: e.payload.message });
              return { state: couldNotOpenAlbum };
            },
          });

        for (const at of settledStates) {
          m.state(at)
            /** The person starts changing their name; the screen shows it is busy. */
            .on(setName, {
              to: [savingName],
              handler: (e, opts) => {
                opts.context.set({ ...opts.context.get(), ...cleanSlate });
                return { state: savingName.create(e.payload) };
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
                ...cleanSlate,
                reloadAfterName: true,
              });
              return { state: savingName.create(e.payload) };
            },
          });
        m.state(savingName)
          /** The new name is saved. */
          .effect({
            name: "savingName",
            sends: [nameSaved, renameFailed],
            fn: (input) =>
              askBackend(input, {
                ask: () => port.setName(input.state.payload.name),
                done: (result) =>
                  result
                    ? nameSaved.create({ name: result.name })
                    : renameFailed.create({ message: "setName returned no data" }),
                failed: ({ message }) => renameFailed.create({ message }),
              }),
          })
          /** The new name is saved and shown everywhere. */
          .on(nameSaved, {
            to: [showingAlbums, loadingAlbums],
            handler: (e, opts) => {
              const reload = opts.context.get().reloadAfterName;
              opts.context.set({
                ...opts.context.get(),
                ...cleanSlate,
                userName: e.payload.name,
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
                ...cleanSlate,
                reloadAfterName: reload,
                error: e.payload.message,
              });
              return { state: reload ? loadingAlbums : couldNotSaveName };
            },
          });

        for (const at of actableStates) {
          m.state(at)
            /** The person changes an album; the screen shows it is busy. */
            .on(changeAlbum, {
              to: [changingAlbum],
              handler: ({ payload: change }, { context }) => {
                // In the context too: the screen says how it ended once this state is left.
                context.set({
                  ...context.get(),
                  ...cleanSlate,
                  pendingChange: change,
                });
                return { state: changingAlbum.create(change) };
              },
            });
        }
        m.state(changingAlbum)
          /** The change is made, then the lists are loaded again so every list is current. */
          .effect({
            name: "changingAlbum",
            sends: [loaded, lastCopiesFound, albumChangeFailed],
            fn: (input) =>
              askBackend(input, {
                ask: () => changeAndList(port, input.state.payload),
                done: (outcome) => outcome,
                failed: (why) => albumChangeFailed.create(why),
              }),
          })
          /** The album was not left: the Leave sheet asks again, with the right number. */
          .on(lastCopiesFound, {
            to: [showingAlbums],
            handler: (e, opts) => {
              const lastCopies = e.payload;
              opts.context.set({ ...opts.context.get(), pendingChange: null, lastCopies });
              return { state: showingAlbums };
            },
          })
          /** The change is done and the lists are current. */
          .on(loaded, {
            to: [showingAlbums],
            handler: (e, opts) => {
              opts.context.set({
                ...opts.context.get(),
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

function startChange(change: AlbumChange) {
  foldersActor.send(changeAlbum.create(change));
}

export const folders = {
  state: () => nameOf(foldersActor.snapshot()),
  refresh: () => foldersActor.send(refresh.create()),
  create: (name: string, kind?: "originals") =>
    foldersActor.send(createFolder.create(kind ? { name, kind } : { name })),
  switchTo: (folderId: string) => foldersActor.send(setActive.create({ folderId })),
  rename: (name: string) => foldersActor.send(setName.create({ name })),
  /** Loads the albums again only when they did not load: a page's Retry can be about its photos alone. */
  retry: () => {
    if (folders.state() === "couldNotLoadAlbums") folders.refresh();
  },
  archive: (folderId: string, name: string) => startChange({ kind: "archive", folderId, name }),
  restore: (folderId: string, name: string) => startChange({ kind: "restore", folderId, name }),
  /** Resolves once the album was left or not. With an answer the album is still here: tell the person this and ask again. */
  async leave(target: LeaveTarget): Promise<LastCopiesShown | undefined> {
    startChange({ kind: "leave", ...target });
    await foldersActor.settled();
    return foldersActor.snapshot().context.lastCopies;
  },
  delete: (folderId: string, name: string) => startChange({ kind: "delete", folderId, name }),
  dismissNotice: (folderId: string, name: string) =>
    startChange({ kind: "dismiss", folderId, name }),
  dismissWhoLeft: (folderId: string, name: string) =>
    startChange({ kind: "dismissWhoLeft", folderId, name }),
  dismissWhoJoined: (folderId: string, name: string) =>
    startChange({ kind: "dismissWhoJoined", folderId, name }),
  askToAddPhotos: (folderId: string, name: string) =>
    startChange({ kind: "askToAdd", folderId, name }),
  setKeepAll: (setting: KeepAllChange, name: string) =>
    startChange({ kind: "keepAll", ...setting, name }),
  setKeepEach: (target: KeepEachTarget) => startChange({ kind: "keepEach", ...target }),
  /** Without `cover` the photo marked now is the Cover photo no more. */
  setCover: (change: AlbumTarget & SetCoverArgs) => startChange({ kind: "cover", ...change }),
  chooseComputer: (choice: ComputerTarget) => startChange({ kind: "computer", ...choice }),
};
