import { Actor, event, machine, type Snapshot, state } from "@mantaq/core";
import type { Flag } from "@justus/core";
import { gateway } from "../gateway";
import { askBackend, type Reply, type Why } from "./actor-utils";

/**
 * The Admin's list of reports for one album. Reports come from members' drives, so the list is
 * read from the album and reloaded when a report is added or dismissed. Acting on a report (remove
 * the photo, or the person from the album) also dismisses it, and only once the action worked.
 * Only the Admin can read or dismiss reports; the backend refuses anyone else.
 */

export type FlagsPort = Pick<typeof gateway, "flags" | "dismissFlag" | "remove" | "removeMember">;

export type FlagAction = "removePhoto" | "removeMember";

type FlagsContext = {
  folderId: string | undefined;
  flags: Flag[];
  sheetOpen: boolean;
  /** Another album was opened, or its reports changed, while a report was handled; they are read after that. */
  isLoadWaiting: boolean;
};

/** A report and what is done about it; `dismiss` only takes it off the list. */
type HandledReport = {
  folderId: string;
  id: string;
  action: FlagAction | "dismiss";
  photoId: string | undefined;
  memberKey: string;
  name: string;
};

/** Nothing is being read or written. */
const flagsIdle = state("flagsIdle")();
/** The album's reports are being read from the backend. */
const loadingFlags = state("loadingFlags")<{ folderId: string }>();
/** One report is handled: its action runs, and it is dismissed only if that worked. The list waits. */
const handlingFlag = state("handlingFlag")<HandledReport>();

/** The Admin opened an album, or asked for its reports again. */
const loadFlags = event("LOAD_FLAGS")<{ folderId: string }>();
/** A report was added or dismissed elsewhere; read the list again. */
const refreshFlags = event("REFRESH_FLAGS")();
/** The Admin opened the Reports sheet. */
const openReports = event("OPEN_REPORTS")();
/** The Admin closed the Reports sheet. */
const closeReports = event("CLOSE_REPORTS")();
/** The Admin chose Dismiss on one report. */
const dismissReport = event("DISMISS_REPORT")<{ id: string }>();
/** The Admin chose an action on one report. */
const actOnReport = event("ACT_ON_REPORT")<{ id: string; action: FlagAction }>();

/** The album's reports were read. */
const flagsLoaded = event("FLAGS_LOADED")<{ flags: Flag[] }>();
/** The album's reports could not be read; the list stays as it was. */
const flagsLoadFailed = event("FLAGS_LOAD_FAILED")<{ message: string }>();
/** The report was dismissed. */
const reportDismissed = event("REPORT_DISMISSED")<{ id: string }>();
/** The report could not be dismissed. */
const dismissFailed = event("DISMISS_FAILED")<{ message: string }>();
/** The action on the report did not work, so the report stays. */
const actionFailed = event("ACTION_FAILED")<Why>();
/** `code`: the backend's, for why, or "". `photoId`: the reported photo, when the report is about one. */
type FailedAction = Why & { photoId: string | undefined };
/** Output for the app: the action on the report did not work, so the report stays. */
export const flagActionFailed = event("FLAG_ACTION_FAILED")<FailedAction>();
type ReportedPerson = { folderId: string; memberKey: string; name: string };
/** Output for the app: the reported person is out of the album. */
export const reportedPersonRemoved = event("REPORTED_PERSON_REMOVED")<ReportedPerson>();

const initialContext: FlagsContext = {
  folderId: undefined,
  flags: [],
  sheetOpen: false,
  isLoadWaiting: false,
};

interface FlagsStore {
  get: () => FlagsContext;
  set: (context: FlagsContext) => void;
}

/** What the app hears once a report was handled: who is out of the album, if anybody. */
function personRemoved(report: HandledReport) {
  if (report.action !== "removeMember") return [];
  const { folderId, memberKey, name } = report;
  return [reportedPersonRemoved.create({ folderId, memberKey, name })];
}

interface HandleOptions {
  id: string;
  action: HandledReport["action"];
}

/** Starts on a report, if it is in the list and names what the action removes. */
function handle(context: FlagsContext, options: HandleOptions) {
  const { folderId, flags: listed } = context;
  const { id, action } = options;
  const about = listed.find((flag) => flag.id === id)?.about;
  if (folderId === undefined || about === undefined) return flagsIdle;
  const { photoId, driveKey: memberKey, name } = about;
  if (action === "removePhoto" && photoId === undefined) return flagsIdle;
  return handlingFlag.create({ folderId, id, action, photoId, memberKey, name });
}

/** After a dismiss or an action: reads the reports if a read was asked for meanwhile, else waits. */
function afterReport(store: FlagsStore) {
  const context = store.get();
  const { folderId, isLoadWaiting } = context;
  if (folderId === undefined || !isLoadWaiting) return flagsIdle;
  store.set({ ...context, isLoadWaiting: false });
  return loadingFlags.create({ folderId });
}

/** The reports port is injected so tests and the flow inspector can drive the machine. */
export const flagsMachine = machine("flags", {
  create: (config: { port?: FlagsPort }) => {
    const { port = gateway } = config;
    return Actor({
      inputs: [loadFlags, refreshFlags, openReports, closeReports, dismissReport, actOnReport],
      internal: [flagsLoaded, flagsLoadFailed, reportDismissed, dismissFailed, actionFailed],
      outputs: [flagActionFailed, reportedPersonRemoved],
      states: [flagsIdle, loadingFlags, handlingFlag],
      initial: flagsIdle,
      context: initialContext,
      setup: (m) => {
        m.any()
          /** The Admin opened the Reports sheet; it is shown, whatever is being read or written. */
          .on(openReports, {
            handler: (_e, options) => {
              options.context.set({ ...options.context.get(), sheetOpen: true });
              return {};
            },
          })
          /** The Admin closed the Reports sheet; it is hidden, and what is running goes on. */
          .on(closeReports, {
            handler: (_e, options) => {
              options.context.set({ ...options.context.get(), sheetOpen: false });
              return {};
            },
          });
        m.state(flagsIdle)
          /** Loading the album just opened: a new album starts with no reports shown. */
          .on(loadFlags, {
            to: [loadingFlags, flagsIdle],
            handler: (e, options) => {
              const { folderId } = e.payload;
              if (options.context.get().folderId === folderId) return { state: flagsIdle };
              options.context.set({ ...initialContext, folderId });
              return { state: loadingFlags.create({ folderId }) };
            },
          })
          /** A new report arrived or one was dismissed: read the album again. */
          .on(refreshFlags, {
            to: [loadingFlags, flagsIdle],
            handler: (_e, options) => {
              const folderId = options.context.get().folderId;
              if (folderId === undefined) return { state: flagsIdle };
              return { state: loadingFlags.create({ folderId }) };
            },
          })
          /** Dismiss starts only for a report in the list. */
          .on(dismissReport, {
            to: [handlingFlag, flagsIdle],
            handler: (e, options) => ({
              state: handle(options.context.get(), { id: e.payload.id, action: "dismiss" }),
            }),
          })
          /** An action starts only for a report in the list that names what it acts on. */
          .on(actOnReport, {
            to: [handlingFlag, flagsIdle],
            handler: (e, options) => ({ state: handle(options.context.get(), e.payload) }),
          });
        m.state(loadingFlags)
          /** The album's reports are read; the list is replaced by what the backend holds. */
          .effect({
            name: "loadingFlags",
            sends: [flagsLoaded, flagsLoadFailed],
            fn: (input) =>
              askBackend(input, {
                ask: () => port.flags(input.state.payload.folderId),
                done: (result) => flagsLoaded.create({ flags: result?.flags ?? [] }),
                failed: ({ message }) => flagsLoadFailed.create({ message }),
              }),
          })
          /** Another album was opened: its reports are read, and those of the first are dropped. */
          .on(loadFlags, {
            to: [loadingFlags],
            handler: (e, options) => {
              const { folderId } = e.payload;
              if (options.context.get().folderId === folderId) return {};
              options.context.set({ ...initialContext, folderId });
              return { state: loadingFlags.create({ folderId }) };
            },
          })
          /** The album's reports were read; the list is replaced by them. */
          .on(flagsLoaded, {
            to: [flagsIdle],
            handler: (e, options) => {
              options.context.set({ ...options.context.get(), flags: e.payload.flags });
              return { state: flagsIdle };
            },
          })
          /** Reading failed: the list stays as it was and the failure is logged. */
          .on(flagsLoadFailed, {
            to: [flagsIdle],
            handler: (e) => {
              console.error("flags: could not load", e.payload.message);
              return { state: flagsIdle };
            },
          });
        m.state(handlingFlag)
          /** The photo or person is removed, unless the Admin only dismisses; only then is the report dismissed. */
          .effect({
            name: "handlingFlag",
            sends: [reportDismissed, dismissFailed, actionFailed],
            fn: async (input) => {
              const report = input.state.payload;
              const { folderId, id } = report;
              let isRemoved = false;
              await askBackend(input, {
                ask: () => removeFor(port, report),
                done: () => {
                  isRemoved = true;
                  return undefined;
                },
                failed: (why) => actionFailed.create(why),
              });
              if (!isRemoved) return;
              await askBackend(input, {
                ask: () => port.dismissFlag({ folderId, id }),
                done: () => reportDismissed.create({ id }),
                failed: ({ message }) => dismissFailed.create({ message }),
              });
            },
          })
          /** Another album was opened: its reports are read once this is over. */
          .on(loadFlags, {
            handler: (e, options) => {
              const { folderId } = e.payload;
              if (options.context.get().folderId === folderId) return {};
              options.context.set({ ...initialContext, folderId, isLoadWaiting: true });
              return {};
            },
          })
          /** A report was added or dismissed elsewhere: the list is read again once this is over. */
          .on(refreshFlags, {
            handler: (_e, options) => {
              options.context.set({ ...options.context.get(), isLoadWaiting: true });
              return {};
            },
          })
          /** The report is dismissed; it is removed from the list. */
          .on(reportDismissed, {
            to: [loadingFlags, flagsIdle],
            handler: (e, options) => {
              const context = options.context.get();
              const emit = personRemoved(options.state.payload);
              options.context.set({
                ...context,
                flags: context.flags.filter((f) => f.id !== e.payload.id),
              });
              return { state: afterReport(options.context), emit };
            },
          })
          /** The report could not be dismissed; the error is logged and the list stays. */
          .on(dismissFailed, {
            to: [loadingFlags, flagsIdle],
            handler: (e, options) => {
              console.error("flags: could not dismiss", e.payload.message);
              const emit = personRemoved(options.state.payload);
              return { state: afterReport(options.context), emit };
            },
          })
          /** The action did not work; the error is logged and the report stays. */
          .on(actionFailed, {
            to: [loadingFlags, flagsIdle],
            handler: (e, options) => {
              const { message, code } = e.payload;
              const { photoId } = options.state.payload;
              console.error("flags: action on report failed", message);
              return {
                state: afterReport(options.context),
                emit: [flagActionFailed.create({ message, code, photoId })],
              };
            },
          });
      },
    });
  },
});

/** Removes the reported photo, or the person from the album; a dismiss removes nothing. */
function removeFor(port: FlagsPort, report: HandledReport): Promise<Reply<unknown>> {
  const { action, folderId, photoId, memberKey } = report;
  switch (action) {
    case "removePhoto":
      return port.remove(photoId ?? "", folderId);
    case "removeMember":
      return port.removeMember(folderId, memberKey);
    case "dismiss":
      return Promise.resolve([undefined, undefined]);
  }
}

/** The reports for the album on screen, newest first. */
export function reportsOf(snapshot: Snapshot<FlagsContext>): Flag[] {
  return [...snapshot.context.flags].sort((a, b) => b.at - a.at);
}

export const flagsActor = flagsMachine.create({});

/** The reports for the album on screen, newest first. */
export function flagsList(): Flag[] {
  return reportsOf(flagsActor.snapshot());
}

/** The album the reports are about. */
export function flagsFolderId(): string | undefined {
  return flagsActor.snapshot().context.folderId;
}

/** Whether the Reports sheet is open. */
export function flagsSheetOpen(): boolean {
  return flagsActor.snapshot().context.sheetOpen;
}

export const flags = {
  load: (folderId: string): void => flagsActor.send(loadFlags.create({ folderId })),
  refresh: (): void => flagsActor.send(refreshFlags.create()),
  openSheet: (): void => flagsActor.send(openReports.create()),
  closeSheet: (): void => flagsActor.send(closeReports.create()),
  dismiss: (id: string): void => flagsActor.send(dismissReport.create({ id })),
  act: (input: { id: string; action: FlagAction }): void =>
    flagsActor.send(actOnReport.create({ id: input.id, action: input.action })),
};
