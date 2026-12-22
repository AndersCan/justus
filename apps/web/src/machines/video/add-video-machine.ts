import { Actor, type Clock, event, machine, type Snapshot, state } from "@mantaq/core";

/**
 * Videos picked for an album are checked, shrunk and saved one at a time. Photos were already
 * added before this starts. Each video ends added, or not added with a reason.
 */

/** A picked video, by its id and file name. */
export type VideoRef = { id: string; name: string };

/** Why a video was not added. */
export type VideoReason =
  | "cannotRead"
  | "cannotShrink"
  | "soundLost"
  | "tooLong"
  | "tooBig"
  | "noSpace"
  | "writeFailed"
  | "cancelled"
  | "closedWhileAdding"
  | "addRightLost";

/** How one video ended. */
export type VideoOutcome = { id: string; added: boolean; reason?: VideoReason };

/** The quality a video is shrunk to: "default" unless the person switches that one video to "high". */
export type VideoQuality = "default" | "high";

/** The expected bytes of the shrunk copy per quality; `high` is absent when High is not offered. */
export type VideoSizes = { default: number; high?: number };

export type AddVideoContext = {
  /** Videos picked and not started yet, in picked order. */
  waiting: VideoRef[];
  /** The video being added now, if any. */
  current: VideoRef | undefined;
  /** How far the shrink of the current video has got, from 0 to 1. */
  progress: number;
  /** How many times the current video was interrupted while shrinking. */
  interruptions: number;
  /** The shrunk temporary file of the current video, removed when the job ends. */
  temp: string | undefined;
  /** One entry per video that has ended. */
  outcomes: VideoOutcome[];
  /** The quality the current video is shrunk to; every new video starts at "default". */
  quality: VideoQuality;
  /** The expected bytes from the check of the current video, or undefined before the check passes. */
  sizes: VideoSizes | undefined;
  /** True while the current video is cleaned up before it is shrunk again at the new quality. */
  restarting: boolean;
};

/** What the shrink needs: the video, the quality, and where its progress is reported. */
export type ShrinkOptions = {
  video: VideoRef;
  quality: VideoQuality;
  progress: (p: number) => void;
};

/**
 * The work the device does. Each call may reject; a rejection is a failure of that step.
 * Without a port the job waits forever, so nothing is written.
 */
export type AddVideoPort = {
  /** Checks the device can read, shrink and keep the sound of the video, and that it fits the length, size and free space. Resolves with the expected sizes when it can be added, or with the reason it cannot. */
  check: (video: VideoRef) => Promise<{ sizes: VideoSizes } | { reason: VideoReason }>;
  /** Shrinks the video at the given quality into a temporary file, reporting progress from 0 to 1. The copy is never larger than the source, and one that cannot be made smaller is refused with cannotShrink. */
  shrink: (options: ShrinkOptions) => Promise<{ file: string } | { reason: VideoReason }>;
  /** Writes the shrunk file into the album in one write. */
  save: (video: VideoRef, file: string) => Promise<void>;
  /** Removes the temporary file, if there is one. */
  cleanUp: (file: string | undefined) => Promise<void>;
};

/** No video is being added. */
const nothingToAdd = state("nothingToAdd")();
/** The current video is being checked. */
const checking = state("checking")();
/** The current video is being shrunk; progress is shown. */
const shrinking = state("shrinking")();
/** The shrunk file is written to the album. */
const saving = state("saving")();
/** The temporary files of the current video are removed; a restart at a new quality follows when restarting is set. */
const cleaningUp = state("cleaningUp")();
/** The current video was interrupted twice; the person can retry or cancel. */
const stopped = state("stopped")();

/** Videos were picked; they join the queue. */
const videosPicked = event("VIDEOS_PICKED")<{ videos: VideoRef[] }>();
/** The person cancelled the video with this id. */
const cancelPressed = event("CANCEL_PRESSED")<{ id: string }>();
/** The app was interrupted while shrinking the current video. */
const interrupted = event("INTERRUPTED")();
/** The person pressed Retry after the job stopped. */
const retryPressed = event("RETRY_PRESSED")();
/** The album was left, the person was removed, or the album was deleted. */
const addRightLost = event("ADD_RIGHT_LOST")();
/** The app was killed while this video was being added last time. */
const markerFound = event("MARKER_FOUND")<{ id: string }>();
/** The person picked a quality for the video with this id; it acts only on the current video. */
const qualityPicked = event("QUALITY_PICKED")<{ id: string; quality: VideoQuality }>();

/** The shrink reported progress. */
const progressed = event("PROGRESSED")<{ progress: number }>();
/** The check passed, with the expected sizes. */
const checkPassed = event("CHECK_PASSED")<{ sizes: VideoSizes }>();
/** The check found a reason the video cannot be added. */
const checkFailed = event("CHECK_FAILED")<{ reason: VideoReason }>();
/** The shrink finished; the file is ready to save. */
const shrunk = event("SHRUNK")<{ file: string }>();
/** The shrink failed for a reason. */
const shrinkFailed = event("SHRINK_FAILED")<{ reason: VideoReason }>();
/** The album write finished. */
const saved = event("SAVED")();
/** The album write failed. */
const saveFailed = event("SAVE_FAILED")();
/** The temporary files were removed. */
const cleanedUp = event("CLEANED_UP")();

/** A video was added to the album. */
const videoAdded = event("VIDEO_ADDED")<{ id: string }>();
/** A video was not added, with the reason. */
const videoNotAdded = event("VIDEO_NOT_ADDED")<{ id: string; reason: VideoReason }>();

/** One output event that a video was not added. */
type NotAddedEvent = ReturnType<typeof videoNotAdded.create>;

/** The fields that belong to one run of one video; they start empty each time. */
const emptyJob = {
  progress: 0,
  interruptions: 0,
  temp: undefined,
  restarting: false,
} as const;

/** Takes the first waiting video as the current one, with a fresh job at the default quality. */
function startNext(c: AddVideoContext): AddVideoContext {
  const [next, ...rest] = c.waiting;
  return {
    ...c,
    ...emptyJob,
    waiting: rest,
    current: next,
    quality: "default",
    sizes: undefined,
  };
}

/** The next waiting video starts by itself; the job rests in nothingToAdd only when none waits. */
function afterCurrent(c: AddVideoContext) {
  if (c.waiting.length > 0) return { state: checking, context: startNext(c) };
  return { state: nothingToAdd, context: { ...c, ...emptyJob, current: undefined } };
}

/** A quality the person picked for the video with this id. */
type QualityPick = { id: string; quality: VideoQuality };

/** A quality switch acts only on the current video, only to a different quality, and only when High is offered. */
function acceptsQuality(c: AddVideoContext, payload: QualityPick) {
  return (
    c.current?.id === payload.id && c.quality !== payload.quality && c.sizes?.high !== undefined
  );
}

/** Records the current video as not added with a reason. */
function endCurrent(
  c: AddVideoContext,
  reason: VideoReason,
): { context: AddVideoContext; emit: NotAddedEvent[] } {
  const id = c.current?.id ?? "";
  return {
    context: { ...c, outcomes: [...c.outcomes, { id, added: false, reason }] },
    emit: [videoNotAdded.create({ id, reason })],
  };
}

/** What leaving the queue needs: the context, the video id and the reason. */
type LeaveQueueOptions = { context: AddVideoContext; id: string; reason: VideoReason };

/** Takes a waiting video out of the queue and records it as not added with a reason. */
function leaveQueue(options: LeaveQueueOptions): {
  context: AddVideoContext;
  emit: NotAddedEvent[];
} {
  const { context, id, reason } = options;
  return {
    context: {
      ...context,
      waiting: context.waiting.filter((v) => v.id !== id),
      outcomes: [...context.outcomes, { id, added: false, reason }],
    },
    emit: [videoNotAdded.create({ id, reason })],
  };
}

const addVideoInitialContext: AddVideoContext = {
  waiting: [],
  current: undefined,
  ...emptyJob,
  outcomes: [],
  quality: "default",
  sizes: undefined,
};

export const addVideoMachine = machine("addVideo", {
  /** The clock is passed through like the other machines; the port does the device work. */
  create: (options: { clock: Clock; port?: AddVideoPort }) => {
    /** The port the job calls; without one, every call waits forever. */
    const port: AddVideoPort = options.port ?? {
      check: () => new Promise(() => {}),
      shrink: () => new Promise(() => {}),
      save: () => new Promise(() => {}),
      cleanUp: () => Promise.resolve(),
    };
    return Actor({
      inputs: [
        videosPicked,
        cancelPressed,
        interrupted,
        retryPressed,
        addRightLost,
        markerFound,
        qualityPicked,
      ],
      internal: [
        progressed,
        checkPassed,
        checkFailed,
        shrunk,
        shrinkFailed,
        saved,
        saveFailed,
        cleanedUp,
      ],
      outputs: [videoAdded, videoNotAdded],
      states: [nothingToAdd, checking, shrinking, saving, cleaningUp, stopped],
      initial: nothingToAdd,
      context: addVideoInitialContext,
      setup: (m) => {
        m.state(nothingToAdd)
          /** Picked videos start at once with the first one; an empty pick does nothing. */
          .on(videosPicked, {
            to: [checking],
            handler: (e, handlerOptions) => {
              if (e.payload.videos.length === 0) return {};
              handlerOptions.context.set(
                startNext({ ...handlerOptions.context.get(), waiting: e.payload.videos }),
              );
              return { state: checking };
            },
          });

        for (const at of [checking, shrinking, saving, cleaningUp, stopped]) {
          m.state(at)
            /** Picking never waits: the videos join the queue behind the others. */
            .on(videosPicked, {
              to: [],
              handler: (e, handlerOptions) => {
                const c = handlerOptions.context.get();
                handlerOptions.context.set({ ...c, waiting: [...c.waiting, ...e.payload.videos] });
                return {};
              },
            });
        }

        for (const at of [checking, shrinking, saving, stopped]) {
          m.state(at)
            /** Cancelling the current video ends it and sends it to cleaning up; a waiting one just leaves the queue. */
            .on(cancelPressed, {
              to: [cleaningUp],
              handler: (e, handlerOptions) => {
                const c = handlerOptions.context.get();
                if (c.current?.id !== e.payload.id) {
                  if (!c.waiting.some((v) => v.id === e.payload.id)) return {};
                  const left = leaveQueue({ context: c, id: e.payload.id, reason: "cancelled" });
                  handlerOptions.context.set(left.context);
                  return { emit: left.emit };
                }
                const ended = endCurrent(c, "cancelled");
                handlerOptions.context.set(ended.context);
                return { state: cleaningUp, emit: ended.emit };
              },
            });
        }

        for (const at of [shrinking, saving, stopped]) {
          m.state(at)
            /** A quality switch on the current video cleans up its temporary file and shrinks it again at the new quality; no outcome is recorded. */
            .on(qualityPicked, {
              to: [cleaningUp],
              handler: (e, handlerOptions) => {
                const c = handlerOptions.context.get();
                if (!acceptsQuality(c, e.payload)) return {};
                handlerOptions.context.set({
                  ...c,
                  quality: e.payload.quality,
                  interruptions: 0,
                  progress: 0,
                  restarting: true,
                });
                return { state: cleaningUp };
              },
            });
        }

        m.state(cleaningUp)
          /** The current video already has its outcome, so cancelling it changes nothing; a waiting one leaves the queue. While restarting, cancelling the current video records it as cancelled and the job moves on once the cleanup ends. */
          .on(cancelPressed, {
            to: [],
            handler: (e, handlerOptions) => {
              const c = handlerOptions.context.get();
              if (c.current?.id === e.payload.id) {
                if (!c.restarting) return {};
                const ended = endCurrent(c, "cancelled");
                handlerOptions.context.set({ ...ended.context, restarting: false });
                return { emit: ended.emit };
              }
              if (!c.waiting.some((v) => v.id === e.payload.id)) return {};
              const left = leaveQueue({ context: c, id: e.payload.id, reason: "cancelled" });
              handlerOptions.context.set(left.context);
              return { emit: left.emit };
            },
          })
          /** While restarting, a quality switch only changes the quality; the shrink starts after the cleanup. After the save or a cancel, it changes nothing. */
          .on(qualityPicked, {
            to: [],
            handler: (e, handlerOptions) => {
              const c = handlerOptions.context.get();
              if (!c.restarting || !acceptsQuality(c, e.payload)) return {};
              handlerOptions.context.set({ ...c, quality: e.payload.quality });
              return {};
            },
          });

        for (const at of [nothingToAdd, checking, shrinking, saving, cleaningUp, stopped]) {
          m.state(at)
            /** The album was lost: the queue is emptied and each waiting video is not added; the current one, if any, is cleaned up. */
            .on(addRightLost, {
              to: [cleaningUp, nothingToAdd],
              handler: (_e, handlerOptions) => {
                const c = handlerOptions.context.get();
                const queued = c.waiting.map((v) => ({
                  id: v.id,
                  added: false,
                  reason: "addRightLost" as const,
                }));
                const emit = queued.map((q) =>
                  videoNotAdded.create({ id: q.id, reason: "addRightLost" }),
                );
                const cleared: AddVideoContext = {
                  ...c,
                  waiting: [],
                  outcomes: [...c.outcomes, ...queued],
                };
                if (at === cleaningUp && c.restarting) {
                  /** The restarting video was never shrunk again, so it is recorded as not added here. */
                  const ended = endCurrent(cleared, "addRightLost");
                  handlerOptions.context.set({ ...ended.context, restarting: false });
                  return { emit: [...emit, ...ended.emit] };
                }
                if (at === nothingToAdd || at === cleaningUp) {
                  handlerOptions.context.set(cleared);
                  return { emit };
                }
                const ended = endCurrent(cleared, "addRightLost");
                handlerOptions.context.set(ended.context);
                return { state: cleaningUp, emit: [...emit, ...ended.emit] };
              },
            })
            /** A marker from the last run means that video was open when the app was killed: it is recorded as not added, leaves the queue, and nothing starts. */
            .on(markerFound, {
              to: [],
              handler: (e, handlerOptions) => {
                const c = handlerOptions.context.get();
                const id = e.payload.id;
                if (c.waiting.some((v) => v.id === id)) {
                  const left = leaveQueue({ context: c, id, reason: "closedWhileAdding" });
                  handlerOptions.context.set(left.context);
                  return { emit: left.emit };
                }
                handlerOptions.context.set({
                  ...c,
                  outcomes: [...c.outcomes, { id, added: false, reason: "closedWhileAdding" }],
                });
                return { emit: [videoNotAdded.create({ id, reason: "closedWhileAdding" })] };
              },
            });
        }

        m.state(checking)
          /** The check passed: the video is shrunk next. The quality falls back to "default" when the new check no longer offers High. */
          .on(checkPassed, {
            to: [shrinking],
            handler: (e, handlerOptions) => {
              const c = handlerOptions.context.get();
              handlerOptions.context.set({
                ...c,
                sizes: e.payload.sizes,
                quality: e.payload.sizes.high === undefined ? "default" : c.quality,
              });
              return { state: shrinking };
            },
          })
          /** The check found a reason the video cannot be added: it is cleaned up and the next one starts. */
          .on(checkFailed, {
            to: [cleaningUp],
            handler: (e, handlerOptions) => {
              const ended = endCurrent(handlerOptions.context.get(), e.payload.reason);
              handlerOptions.context.set(ended.context);
              return { state: cleaningUp, emit: ended.emit };
            },
          })
          /** Runs the check on the current video and reports whether it passed, with its sizes. */
          .effect({
            name: "checking",
            sends: [checkPassed, checkFailed],
            fn: ({ signal, emit, context }) => {
              const video = context.get().current;
              if (!video) return;
              port.check(video).then(
                (result) => {
                  if (signal.aborted) return;
                  if ("sizes" in result) emit(checkPassed.create({ sizes: result.sizes }));
                  else emit(checkFailed.create({ reason: result.reason }));
                },
                () => {
                  if (!signal.aborted) emit(checkFailed.create({ reason: "cannotRead" }));
                },
              );
            },
          });

        m.state(shrinking)
          /** A progress report from the shrink: the bar moves and the rest of the job stays as it was. */
          .on(progressed, {
            to: [],
            handler: (e, handlerOptions) => {
              handlerOptions.context.set({
                ...handlerOptions.context.get(),
                progress: e.payload.progress,
              });
              return {};
            },
          })
          /** The first interruption starts the same video again from the check, keeping its quality; a second one stops the job. */
          .on(interrupted, {
            to: [checking, stopped],
            handler: (_e, handlerOptions) => {
              const c = handlerOptions.context.get();
              if (c.interruptions === 0) {
                handlerOptions.context.set({ ...c, ...emptyJob, interruptions: 1 });
                return { state: checking };
              }
              handlerOptions.context.set({ ...c, interruptions: 2 });
              return { state: stopped };
            },
          })
          /** The shrink finished: its file is saved next. */
          .on(shrunk, {
            to: [saving],
            handler: (e, handlerOptions) => {
              handlerOptions.context.set({ ...handlerOptions.context.get(), temp: e.payload.file });
              return { state: saving };
            },
          })
          /** The shrink failed for a reason: the video is cleaned up and the next one starts. */
          .on(shrinkFailed, {
            to: [cleaningUp],
            handler: (e, handlerOptions) => {
              const ended = endCurrent(handlerOptions.context.get(), e.payload.reason);
              handlerOptions.context.set(ended.context);
              return { state: cleaningUp, emit: ended.emit };
            },
          })
          /** Runs the shrink on the current video at its quality and reports its progress. */
          .effect({
            name: "shrinking",
            sends: [progressed, shrunk, shrinkFailed],
            fn: ({ signal, emit, context }) => {
              const c = context.get();
              if (!c.current) return;
              port
                .shrink({
                  video: c.current,
                  quality: c.quality,
                  progress: (p) => {
                    if (!signal.aborted) emit(progressed.create({ progress: p }));
                  },
                })
                .then(
                  (result) => {
                    if (signal.aborted) return;
                    if ("file" in result) emit(shrunk.create({ file: result.file }));
                    else emit(shrinkFailed.create({ reason: result.reason }));
                  },
                  () => {
                    if (!signal.aborted) emit(shrinkFailed.create({ reason: "cannotShrink" }));
                  },
                );
            },
          });

        m.state(saving)
          /** The write landed: the video is added and its temporary files are cleaned up before the next one starts. */
          .on(saved, {
            to: [cleaningUp],
            handler: (_e, handlerOptions) => {
              const c = handlerOptions.context.get();
              const id = c.current?.id ?? "";
              handlerOptions.context.set({ ...c, outcomes: [...c.outcomes, { id, added: true }] });
              return { state: cleaningUp, emit: [videoAdded.create({ id })] };
            },
          })
          /** The write failed: the temporary file is cleaned up and the video is not added. */
          .on(saveFailed, {
            to: [cleaningUp],
            handler: (_e, handlerOptions) => {
              const ended = endCurrent(handlerOptions.context.get(), "writeFailed");
              handlerOptions.context.set(ended.context);
              return { state: cleaningUp, emit: ended.emit };
            },
          })
          /** Writes the shrunk file to the album in one write; the entry appears last. */
          .effect({
            name: "saving",
            sends: [saved, saveFailed],
            fn: ({ signal, emit, context }) => {
              const c = context.get();
              if (!c.current || c.temp === undefined) return;
              port.save(c.current, c.temp).then(
                () => {
                  if (!signal.aborted) emit(saved.create());
                },
                () => {
                  if (!signal.aborted) emit(saveFailed.create());
                },
              );
            },
          });

        m.state(cleaningUp)
          /** The temporary files are gone: a restart shrinks the same video again at its new quality; otherwise the next video starts, or the job goes nothingToAdd. */
          .on(cleanedUp, {
            to: [checking, nothingToAdd, shrinking],
            handler: (_e, handlerOptions) => {
              const c = handlerOptions.context.get();
              if (c.restarting) {
                handlerOptions.context.set({ ...c, temp: undefined, restarting: false });
                return { state: shrinking };
              }
              const next = afterCurrent(c);
              handlerOptions.context.set(next.context);
              return { state: next.state };
            },
          })
          /** Removes the temporary file of the current video, if one was made. A failed removal still counts as done. */
          .effect({
            name: "cleaningUp",
            sends: [cleanedUp],
            fn: ({ signal, emit, context }) => {
              function done() {
                if (!signal.aborted) emit(cleanedUp.create());
              }
              port.cleanUp(context.get().temp).then(done, done);
            },
          });

        m.state(stopped)
          /** Retry starts the current video again with a fresh count; its quality is kept, or falls back to "default" when the new check no longer offers High. */
          .on(retryPressed, {
            to: [checking],
            handler: (_e, handlerOptions) => {
              handlerOptions.context.set({ ...handlerOptions.context.get(), ...emptyJob });
              return { state: checking };
            },
          });
      },
    });
  },
});

/** What the page reads: the queue and the current video, with its progress. */
export function addVideoViewOf(snapshot: Snapshot<AddVideoContext>): {
  state: string;
  current: VideoRef | undefined;
  waitingCount: number;
  progress: number;
} {
  return {
    state: snapshot.path[0],
    current: snapshot.context.current,
    waitingCount: snapshot.context.waiting.length,
    progress: snapshot.context.progress,
  };
}
