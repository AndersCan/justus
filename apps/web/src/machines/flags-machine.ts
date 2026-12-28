import { Actor, event, machine, type Snapshot, state } from "@mantaq/core";
import type { Flag } from "@justus/core";
import { gateway } from "../gateway";
import { runInvoke } from "./actor-utils";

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
  /** Another album was opened, or its reports changed, while a report was dismissed or acted on; they are read after that. */
  isLoadWaiting: boolean;
};

/** Nothing is being read or written. */
const flagsIdle = state("flagsIdle")();
/** The album's reports are being read from the backend. */
const loadingFlags = state("loadingFlags")<{ folderId: string }>();
/** One report is being dismissed; the list waits. */
const dismissingFlag = state("dismissingFlag")<{ folderId: string; id: string }>();
/** A report's action is running; the report is dismissed only if the action worked. */
const actingOnFlag = state("actingOnFlag")<{
  folderId: string;
  id: string;
  action: FlagAction;
  photoId?: string;
  memberKey: string;
  name: string;
}>();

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
const actionFailed = event("ACTION_FAILED")<{ message: string; code?: string }>();
/** `code`: the backend's, for why. `photoId`: the reported photo, when the report is about one. */
type FailedAction = { message: string; code?: string; photoId?: string };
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

/** What the app hears once an action on a report worked: who is out of the album, if anybody. */
function personRemoved(done: ReportedPerson & { action: FlagAction }) {
  if (done.action !== "removeMember") return [];
  const { folderId, memberKey, name } = done;
  return [reportedPersonRemoved.create({ folderId, memberKey, name })];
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
      states: [flagsIdle, loadingFlags, dismissingFlag, actingOnFlag],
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
            to: [dismissingFlag, flagsIdle],
            handler: (e, options) => {
              const { folderId, flags } = options.context.get();
              if (folderId === undefined || !flags.some((f) => f.id === e.payload.id)) {
                return { state: flagsIdle };
              }
              return { state: dismissingFlag.create({ folderId, id: e.payload.id }) };
            },
          })
          /** An action starts only for a report in the list that names what it acts on. */
          .on(actOnReport, {
            to: [actingOnFlag, flagsIdle],
            handler: (e, options) => {
              const { folderId, flags } = options.context.get();
              const flag = flags.find((f) => f.id === e.payload.id);
              if (folderId === undefined || flag === undefined) return { state: flagsIdle };
              const { action } = e.payload;
              if (action === "removePhoto" && flag.about.photoId === undefined) {
                return { state: flagsIdle };
              }
              return {
                state: actingOnFlag.create({
                  folderId,
                  id: flag.id,
                  action,
                  photoId: flag.about.photoId,
                  memberKey: flag.about.driveKey,
                  name: flag.about.name,
                }),
              };
            },
          });
        m.state(loadingFlags)
          /** The album's reports are read; the list is replaced by what the backend holds. */
          .effect({
            name: "loadingFlags",
            sends: [flagsLoaded, flagsLoadFailed],
            fn: ({ signal, emit, state: current }) =>
              runInvoke(
                signal,
                () => port.flags(current.payload.folderId),
                (result) =>
                  emit(
                    flagsLoaded.create({
                      flags: (result as { flags: Flag[] } | null)?.flags ?? [],
                    }),
                  ),
                (message) => emit(flagsLoadFailed.create({ message })),
              ),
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
        m.state(dismissingFlag)
          /** Dismisses the report on the backend; the list waits. */
          .effect({
            name: "dismissingFlag",
            sends: [reportDismissed, dismissFailed],
            fn: ({ signal, emit, state: current }) => {
              const { folderId, id } = current.payload;
              return runInvoke(
                signal,
                () => port.dismissFlag({ folderId, id }),
                () => emit(reportDismissed.create({ id })),
                (message) => emit(dismissFailed.create({ message })),
              );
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
          /** The report was dismissed; it is removed from the list. */
          .on(reportDismissed, {
            to: [loadingFlags, flagsIdle],
            handler: (e, options) => {
              const ctx = options.context.get();
              options.context.set({
                ...ctx,
                flags: ctx.flags.filter((f) => f.id !== e.payload.id),
              });
              return { state: afterReport(options.context) };
            },
          })
          /** The report could not be dismissed; the error is logged and the list stays. */
          .on(dismissFailed, {
            to: [loadingFlags, flagsIdle],
            handler: (e, options) => {
              console.error("flags: could not dismiss", e.payload.message);
              return { state: afterReport(options.context) };
            },
          });
        m.state(actingOnFlag)
          /** The photo or person is removed; only then is the report dismissed. */
          .effect({
            name: "actingOnFlag",
            sends: [reportDismissed, dismissFailed, actionFailed],
            fn: async ({ signal, emit, state: current }) => {
              const { folderId, id, action, photoId, memberKey } = current.payload;
              let removed = false;
              let failure = "";
              let code: string | undefined;
              await runInvoke(
                signal,
                async () => {
                  const outcome = await removeFor({ port, action, folderId, photoId, memberKey });
                  code = outcome[0]?.code;
                  return outcome;
                },
                () => {
                  removed = true;
                },
                (message) => {
                  failure = message;
                },
              );
              if (signal.aborted) return;
              if (!removed) {
                emit(actionFailed.create({ message: failure, code }));
                return;
              }
              await runInvoke(
                signal,
                () => port.dismissFlag({ folderId, id }),
                () => emit(reportDismissed.create({ id })),
                (message) => emit(dismissFailed.create({ message })),
              );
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
          /** The action worked and the report is dismissed; it is removed from the list. */
          .on(reportDismissed, {
            to: [loadingFlags, flagsIdle],
            handler: (e, options) => {
              const ctx = options.context.get();
              const emit = personRemoved(options.state.payload);
              options.context.set({
                ...ctx,
                flags: ctx.flags.filter((f) => f.id !== e.payload.id),
              });
              return { state: afterReport(options.context), emit };
            },
          })
          /** The action worked but the report could not be dismissed; the error is logged. */
          .on(dismissFailed, {
            to: [loadingFlags, flagsIdle],
            handler: (e, options) => {
              console.error("flags: report acted on but not dismissed", e.payload.message);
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

/** What the chosen action removes, and the port call that removes it. */
interface RemoveForOptions {
  port: FlagsPort;
  action: FlagAction;
  folderId: string;
  photoId: string | undefined;
  memberKey: string;
}

/** Runs the web path for the chosen action: remove the photo, or the person from the album. */
function removeFor(options: RemoveForOptions) {
  switch (options.action) {
    case "removePhoto":
      return options.port.remove(options.photoId ?? "", options.folderId);
    case "removeMember":
      return options.port.removeMember(options.folderId, options.memberKey);
  }
}

export type FlagsState = "flagsIdle" | "loadingFlags" | "dismissingFlag" | "actingOnFlag";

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
