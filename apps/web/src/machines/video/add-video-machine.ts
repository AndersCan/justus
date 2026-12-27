import { Actor, type Clock, event, machine, type Snapshot, state } from "@mantaq/core";

/**
 * Videos picked for an album are checked, shrunk and saved one at a time, for the whole app.
 * No video starts while photos are being added. Each video ends added, or not added with a
 * reason, and the next one starts by itself.
 */

/** A picked video, by its id and file name, and the album it goes into. The queue can hold videos for several albums. */
export type VideoRef = {
  id: string;
  name: string;
  folderId: string;
  /** The estimated size of the High copy, set when that rules High out from the pick on. */
  highTooLarge?: number;
};

/** Why a video was not added. */
export type VideoReason =
  | "cannotRead"
  | "notDownloaded"
  | "noAccess"
  | "copyProtected"
  | "cannotDecode"
  | "cannotEncode"
  | "cannotConvertHdr"
  | "cannotShrink"
  | "soundLost"
  | "tooBig"
  | "noSpace"
  | "needsRestart"
  | "alreadyThere"
  | "writeFailed"
  | "interrupted"
  | "cancelled"
  | "closedWhileAdding"
  | "addRightLost";

/** How one video ended; the page shows its name. */
export type VideoOutcome = {
  video: VideoRef;
  added: boolean;
  reason?: VideoReason;
  /** The person had switched this interrupted video to High, so Retry does too. */
  retryInHigh?: true;
  /** The picture of an added video, on a host that can show it. */
  poster?: string;
};

/** The shrunk copy and its poster, both temporary files. */
export type ShrunkVideo = {
  path: string;
  posterPath: string;
  /** The poster as an image address the page can draw. Absent on a phone, whose files the page cannot read. */
  poster?: string;
  /** The streams were copied from the picked file, not encoded again. */
  isCopy?: true;
  /** What made the copy, `COPY_ENCODER` when nothing was encoded: the backend allows such a file an index of its own. */
  encoder?: string;
  /** What it was made at: "default" when High did not fit. Absent on a file that was copied. */
  quality?: VideoQuality;
};

/** The quality a video is shrunk to: "default" unless the person switches that one video to "high". */
export type VideoQuality = "default" | "high";

/**
 * The bytes of the picked file, and the expected bytes of the copy per quality, never more than the
 * picked file has. `high` is absent when High is not offered.
 */
export type VideoSizes = {
  original: number;
  default: number;
  /** Set when High can be chosen. */
  high?: number;
  /** Set instead of `high` when only its size rules High out. */
  highTooLarge?: number;
};

export type AddVideoContext = {
  /** True while photos are being added: no waiting video starts, and one that already runs goes on. */
  photosAdding: boolean;
  /** The album of each pick whose files are still being read; those videos have no row yet. */
  reading: string[];
  /** Videos picked and not started yet, in picked order. */
  waiting: VideoRef[];
  /** The video being added now, if any. */
  current: VideoRef | undefined;
  /** How far the shrink of the current video has got, from 0 to 1. */
  progress: number;
  /** How many times the current video was interrupted while shrinking. */
  interruptions: number;
  /** The album refused a copy of the current video as picked, so it is encoded from now on. */
  copyRefused: boolean;
  /** The shrunk copy of the current video, removed when the job ends. */
  temp: ShrunkVideo | undefined;
  /** One entry per video that has ended, until the person dismisses them. */
  outcomes: VideoOutcome[];
  /** The quality the current video is shrunk to; every new video starts at "default". */
  quality: VideoQuality;
  /** Ids of waiting videos the person switched to High, each for itself. */
  waitingInHigh: string[];
  /** The expected bytes from the last check of the current video, or undefined before the first check passes. */
  sizes: VideoSizes | undefined;
  /** True while the current video is cleaned up before it is shrunk again at the new quality. */
  restarting: boolean;
};

/** What the shrink needs. `signal` aborts when the person cancels or switches quality. */
export type ShrinkOptions = {
  video: VideoRef;
  quality: VideoQuality;
  /** Whether the picked file may be copied as it is, or must be encoded. */
  copy: "allowed" | "refused";
  progress: (p: number) => void;
  signal: AbortSignal;
};

/** How a shrink ended: with a copy, with a reason, or interrupted by the system. */
export type ShrinkResult = { file: ShrunkVideo } | { reason: VideoReason } | { interrupted: true };

/** What the save needs. `quality` goes into the record. `signal` aborts when the save is no longer wanted. */
export type SaveOptions = {
  video: VideoRef;
  file: ShrunkVideo;
  quality: VideoQuality;
  signal: AbortSignal;
};

/** How a save ended: the entry is in the album, or it is not, for a reason. A refused copy can still be encoded. */
export type SaveResult = { added: true } | { copyRefused: true } | { reason: VideoReason };

/** What the cleanup needs: the video, and its shrunk copy when there is one. */
export type CleanUpOptions = { video: VideoRef; file: ShrunkVideo | undefined };

/**
 * The work the device does. Each call may reject; a rejection is a failure of that step.
 * Without a port the job waits forever, so nothing is written.
 * The picked file is not removed here, because a restart or a retry needs it: it can go once
 * the video has ended, nothing runs for it, and it cannot be tried again (see canRetry).
 */
export type AddVideoPort = {
  /** Checks the device can read, shrink and keep the sound of the video, that the album does not hold it yet, and that it fits the length and size. Resolves with the expected sizes when it can be added, or with the reason it cannot. */
  check: (video: VideoRef) => Promise<{ sizes: VideoSizes } | { reason: VideoReason }>;
  /** Shrinks the video at the given quality into a temporary file, reporting progress from 0 to 1. The copy is never larger than the source or than the backend takes, and one that cannot be made small enough is refused with cannotEncode. It answers `interrupted` only when the app is in front again, since the video is then tried again at once. */
  shrink: (options: ShrinkOptions) => Promise<ShrinkResult>;
  /** Writes the shrunk copy into the album in one write. When the signal aborts before it has answered, the video must not stay in the album: a write that landed anyway is taken out again. */
  save: (options: SaveOptions) => Promise<SaveResult>;
  /** Waits until an aborted shrink or save has really stopped, then removes the shrunk copy. It must always end: nothing else leaves the cleanup. */
  cleanUp: (options: CleanUpOptions) => Promise<void>;
};

/** No video is being added. */
const nothingToAdd = state("nothingToAdd")();
/** Videos are picked, and the first one starts when the photos have been added. */
const waitingForPhotos = state("waitingForPhotos")();
/** The current video is being checked. */
const checking = state("checking")();
/** The current video is being shrunk; progress is shown. */
const shrinking = state("shrinking")();
/** The shrunk file is written to the album. */
const saving = state("saving")();
/** The temporary files of the current video are removed; a restart at a new quality follows when restarting is set. */
const cleaningUp = state("cleaningUp")();

/** A pick for this album began; its files are being read. */
const readingStarted = event("READING_STARTED")<{ folderId: string }>();
/** The files of a pick for this album have been read, or nothing was picked. */
const readingEnded = event("READING_ENDED")<{ folderId: string }>();
/** Videos were picked; they join the queue. */
const videosPicked = event("VIDEOS_PICKED")<{ videos: VideoRef[] }>();
/** Photos are being added to an album. */
const photosStarted = event("PHOTOS_STARTED")();
/** The photos have been added, or their batch ended another way. */
const photosEnded = event("PHOTOS_ENDED")();
/** The person cancelled the video with this id. */
const cancelPressed = event("CANCEL_PRESSED")<{ id: string }>();
/** The person pressed Retry on the video with this id, which ended because it was interrupted twice. */
const retryPressed = event("RETRY_PRESSED")<{ id: string }>();
/** The person can no longer add to this album: they left it, were removed, or it was deleted. */
const addRightLost = event("ADD_RIGHT_LOST")<{ folderId: string }>();
/** The app was killed while this video was being added last time. */
const markerFound = event("MARKER_FOUND")<{ video: VideoRef }>();
/** The person closed the ended video with this id. */
const dismissPressed = event("DISMISS_PRESSED")<{ id: string }>();
/** The person picked a quality for the video with this id, the current one or one that waits. */
const qualityPicked = event("QUALITY_PICKED")<{ id: string; quality: VideoQuality }>();

/** The shrink reported progress. */
const progressed = event("PROGRESSED")<{ progress: number }>();
/** The check passed, with the expected sizes. */
const checkPassed = event("CHECK_PASSED")<{ sizes: VideoSizes }>();
/** The check found a reason the video cannot be added. */
const checkFailed = event("CHECK_FAILED")<{ reason: VideoReason }>();
/** The shrink finished; the file is ready to save. */
const shrunk = event("SHRUNK")<{ file: ShrunkVideo }>();
/** The system stopped the shrink of the current video. */
const interrupted = event("INTERRUPTED")();
/** The shrink failed for a reason. */
const shrinkFailed = event("SHRINK_FAILED")<{ reason: VideoReason }>();
/** The album write finished. */
const saved = event("SAVED")();
/** The album refused the video copied as picked. */
const copyRefused = event("COPY_REFUSED")();
/** The video was not written to the album, for a reason. */
const saveFailed = event("SAVE_FAILED")<{ reason: VideoReason }>();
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
  copyRefused: false,
  temp: undefined,
  restarting: false,
} as const;

/** Takes the first waiting video as the current one, with a fresh job at the quality picked for it while it waited. */
function startNext(c: AddVideoContext): AddVideoContext {
  const [next, ...rest] = c.waiting;
  return {
    ...c,
    ...emptyJob,
    waiting: rest,
    current: next,
    quality: c.waitingInHigh.includes(next.id) ? "high" : "default",
    waitingInHigh: c.waitingInHigh.filter((id) => id !== next.id),
    sizes: undefined,
  };
}

/** With no video running, the next waiting one starts by itself, unless photos are being added; the job rests in nothingToAdd only when none waits. */
function takeNext(c: AddVideoContext) {
  if (c.waiting.length > 0) return startOrHold(c);
  return { state: nothingToAdd, context: withoutCurrent(c) };
}

/** Starts the first waiting video, or holds them all while photos are being added. */
function startOrHold(c: AddVideoContext) {
  if (c.photosAdding) return { state: waitingForPhotos, context: withoutCurrent(c) };
  return { state: checking, context: startNext(c) };
}

/** Two picks for one album can be read at once, so only one of them ends. */
function withoutOne(c: AddVideoContext, ended: { folderId: string }): string[] {
  const index = c.reading.indexOf(ended.folderId);
  return c.reading.filter((_, i) => i !== index);
}

function withoutCurrent(c: AddVideoContext): AddVideoContext {
  return { ...c, ...emptyJob, current: undefined };
}

function posterOf(file: ShrunkVideo | undefined): { poster?: string } {
  return file?.poster === undefined ? {} : { poster: file.poster };
}

/** Whether an ended video can be tried again: only when it was interrupted twice. Its picked file is kept for that. */
export function canRetry(outcome: VideoOutcome): boolean {
  return outcome.reason === "interrupted";
}

/** The ended video the person wants to try again. */
interface RetryOptions {
  id: string;
}

/** Moves an ended video that can be tried again to the back of the queue. The context comes back unchanged when there is none with this id. */
function requeue(c: AddVideoContext, options: RetryOptions): AddVideoContext {
  const retried = c.outcomes.find((o) => o.video.id === options.id && canRetry(o));
  if (!retried) return c;
  return {
    ...c,
    outcomes: c.outcomes.filter((o) => o !== retried),
    waiting: [...c.waiting, retried.video],
    waitingInHigh: retried.retryInHigh ? [...c.waitingInHigh, retried.video.id] : c.waitingInHigh,
  };
}

/** The ended video the person closed. */
interface DismissOptions {
  id: string;
}

/** A failed video is closed alone. Added ones are in the album, so closing one closes them all. */
function withoutDismissed(c: AddVideoContext, options: DismissOptions): AddVideoContext {
  const dismissed = c.outcomes.find((o) => o.video.id === options.id);
  const outcomes = c.outcomes.filter((o) => o !== dismissed && !(dismissed?.added && o.added));
  return { ...c, outcomes };
}

/** The album that no longer takes videos. */
interface LostAlbumOptions {
  folderId: string;
}

/** Ended videos of an album that no longer takes them cannot be tried again. */
function withoutRetries(c: AddVideoContext, options: LostAlbumOptions): AddVideoContext {
  const outcomes = c.outcomes.map((o) =>
    o.video.folderId === options.folderId && canRetry(o)
      ? { ...o, reason: "addRightLost" as const }
      : o,
  );
  return { ...c, outcomes };
}

/** A quality the person picked for the video with this id. */
type QualityPick = { id: string; quality: VideoQuality };

/** A quality switch acts only to a different quality, and not when the check found that High is no option. */
function acceptsQuality(c: AddVideoContext, payload: QualityPick) {
  const isHighPossible = c.sizes ? c.sizes.high !== undefined : !c.current?.highTooLarge;
  return c.current?.id === payload.id && c.quality !== payload.quality && isHighPossible;
}

/** Keeps the quality picked for a waiting video until its turn. A video that does not wait changes nothing. */
function withWaitingQuality(c: AddVideoContext, payload: QualityPick): AddVideoContext {
  const video = c.waiting.find((waiting) => waiting.id === payload.id);
  if (!video || video.highTooLarge !== undefined) {
    return c;
  }
  const others = c.waitingInHigh.filter((id) => id !== payload.id);
  return { ...c, waitingInHigh: payload.quality === "high" ? [...others, payload.id] : others };
}

/** A context with ended videos recorded, and the outputs that say so. */
type Ended = { context: AddVideoContext; emit: NotAddedEvent[] };

/** Which videos ended without being added, and why. */
type NotAdded = { videos: VideoRef[]; reason: VideoReason };

/** Records videos as not added with a reason. */
function recordNotAdded(c: AddVideoContext, options: NotAdded): Ended {
  const { videos, reason } = options;
  const ended = videos.map((video) => ({ video, added: false, reason }));
  return {
    context: { ...c, outcomes: [...c.outcomes, ...ended] },
    emit: videos.map((video) => videoNotAdded.create({ id: video.id, reason })),
  };
}

/** Records the current video as not added with a reason. One that can be tried again keeps its quality. */
function endCurrent(c: AddVideoContext, reason: VideoReason): Ended {
  const { context, emit } = recordNotAdded(c, { videos: c.current ? [c.current] : [], reason });
  if (c.quality !== "high") {
    return { context, emit };
  }
  const outcomes = context.outcomes.map((o) =>
    o.video === c.current && canRetry(o) ? { ...o, retryInHigh: true as const } : o,
  );
  return { context: { ...context, outcomes }, emit };
}

/** What leaving the queue needs: the context, which videos leave and the reason. */
type LeaveQueueOptions = {
  context: AddVideoContext;
  leaves: (video: VideoRef) => boolean;
  reason: VideoReason;
};

/** Takes waiting videos out of the queue and records them as not added with a reason. */
function leaveQueue(options: LeaveQueueOptions): Ended {
  const { context, leaves, reason } = options;
  const waiting = context.waiting.filter((v) => !leaves(v));
  return recordNotAdded(
    { ...context, waiting },
    { videos: context.waiting.filter((v) => leaves(v)), reason },
  );
}

const addVideoInitialContext: AddVideoContext = {
  photosAdding: false,
  reading: [],
  waiting: [],
  current: undefined,
  ...emptyJob,
  outcomes: [],
  quality: "default",
  waitingInHigh: [],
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
        readingStarted,
        readingEnded,
        videosPicked,
        photosStarted,
        photosEnded,
        cancelPressed,
        retryPressed,
        addRightLost,
        markerFound,
        dismissPressed,
        qualityPicked,
      ],
      internal: [
        progressed,
        checkPassed,
        checkFailed,
        shrunk,
        interrupted,
        shrinkFailed,
        saved,
        copyRefused,
        saveFailed,
        cleanedUp,
      ],
      outputs: [videoAdded, videoNotAdded],
      states: [nothingToAdd, waitingForPhotos, checking, shrinking, saving, cleaningUp],
      initial: nothingToAdd,
      context: addVideoInitialContext,
      setup: (m) => {
        m.state(nothingToAdd)
          /** Picked videos start at once with the first one, or wait until the photos are added; an empty pick does nothing. */
          .on(videosPicked, {
            to: [checking, waitingForPhotos],
            handler: (e, handlerOptions) => {
              if (e.payload.videos.length === 0) return {};
              const c = handlerOptions.context.get();
              const next = startOrHold({ ...c, waiting: e.payload.videos });
              handlerOptions.context.set(next.context);
              return { state: next.state };
            },
          })
          /** Retry starts an interrupted video again with a fresh count, or lets it wait until the photos are added. */
          .on(retryPressed, {
            to: [checking, waitingForPhotos],
            handler: (e, handlerOptions) => {
              const c = handlerOptions.context.get();
              const queued = requeue(c, e.payload);
              if (queued === c) return {};
              const next = startOrHold(queued);
              handlerOptions.context.set(next.context);
              return { state: next.state };
            },
          });

        for (const at of [
          nothingToAdd,
          waitingForPhotos,
          checking,
          shrinking,
          saving,
          cleaningUp,
        ]) {
          m.state(at)
            /** A pick for an album is being read: the album says so, and what is being added goes on. */
            .on(readingStarted, {
              to: [],
              handler: (e, handlerOptions) => {
                const c = handlerOptions.context.get();
                handlerOptions.context.set({ ...c, reading: [...c.reading, e.payload.folderId] });
                return {};
              },
            })
            /** The pick is read, so the album no longer says that it is. Its videos arrive with VIDEOS_PICKED. */
            .on(readingEnded, {
              to: [],
              handler: (e, handlerOptions) => {
                const c = handlerOptions.context.get();
                handlerOptions.context.set({ ...c, reading: withoutOne(c, e.payload) });
                return {};
              },
            })
            /** Photos are being added: the next video waits for them, and one that already runs goes on. */
            .on(photosStarted, {
              to: [],
              handler: (_e, handlerOptions) => {
                handlerOptions.context.set({ ...handlerOptions.context.get(), photosAdding: true });
                return {};
              },
            });
        }

        for (const at of [nothingToAdd, checking, shrinking, saving, cleaningUp]) {
          m.state(at)
            /** The photos are added: the next video need not wait for them. */
            .on(photosEnded, {
              to: [],
              handler: (_e, handlerOptions) => {
                handlerOptions.context.set({
                  ...handlerOptions.context.get(),
                  photosAdding: false,
                });
                return {};
              },
            });
        }

        m.state(waitingForPhotos)
          /** The quality of a waiting video is kept until its turn. */
          .on(qualityPicked, {
            to: [],
            handler: (e, handlerOptions) => {
              const c = handlerOptions.context.get();
              handlerOptions.context.set(withWaitingQuality(c, e.payload));
              return {};
            },
          })
          /** The photos are added: the first waiting video starts. */
          .on(photosEnded, {
            to: [checking],
            handler: (_e, handlerOptions) => {
              const c = handlerOptions.context.get();
              handlerOptions.context.set(startNext({ ...c, photosAdding: false }));
              return { state: checking };
            },
          })
          /** Cancelling takes that video out of the queue; with no other left, there is nothing to add. */
          .on(cancelPressed, {
            to: [nothingToAdd],
            handler: (e, handlerOptions) => {
              const left = leaveQueue({
                context: handlerOptions.context.get(),
                leaves: (v) => v.id === e.payload.id,
                reason: "cancelled",
              });
              handlerOptions.context.set(left.context);
              return left.context.waiting.length === 0
                ? { state: nothingToAdd, emit: left.emit }
                : { emit: left.emit };
            },
          })
          /** The right to add to one album was lost: its videos leave the queue; with no other left, there is nothing to add. */
          .on(addRightLost, {
            to: [nothingToAdd],
            handler: (e, handlerOptions) => {
              const { folderId } = e.payload;
              const left = leaveQueue({
                context: withoutRetries(handlerOptions.context.get(), e.payload),
                leaves: (v) => v.folderId === folderId,
                reason: "addRightLost",
              });
              handlerOptions.context.set(left.context);
              return left.context.waiting.length === 0
                ? { state: nothingToAdd, emit: left.emit }
                : { emit: left.emit };
            },
          });

        m.state(nothingToAdd)
          /** The right to add to one album was lost: its interrupted videos can no longer be tried again. */
          .on(addRightLost, {
            to: [],
            handler: (e, handlerOptions) => {
              const c = handlerOptions.context.get();
              handlerOptions.context.set(withoutRetries(c, e.payload));
              return {};
            },
          });

        for (const at of [waitingForPhotos, checking, shrinking, saving, cleaningUp]) {
          m.state(at)
            /** Retry puts an interrupted video at the back of the queue. */
            .on(retryPressed, {
              to: [],
              handler: (e, handlerOptions) => {
                handlerOptions.context.set(requeue(handlerOptions.context.get(), e.payload));
                return {};
              },
            })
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

        for (const at of [checking, shrinking, saving]) {
          m.state(at)
            /** Cancelling the current video ends it and sends it to cleaning up; a waiting one just leaves the queue. */
            .on(cancelPressed, {
              to: [cleaningUp],
              handler: (e, handlerOptions) => {
                const c = handlerOptions.context.get();
                if (c.current?.id !== e.payload.id) {
                  const left = leaveQueue({
                    context: c,
                    leaves: (v) => v.id === e.payload.id,
                    reason: "cancelled",
                  });
                  handlerOptions.context.set(left.context);
                  return { emit: left.emit };
                }
                const ended = endCurrent(c, "cancelled");
                handlerOptions.context.set(ended.context);
                return { state: cleaningUp, emit: ended.emit };
              },
            });
        }

        for (const at of [shrinking, saving]) {
          m.state(at)
            /** A quality switch on the current video cleans up its temporary file and shrinks it again at the new quality; no outcome is recorded. */
            .on(qualityPicked, {
              to: [cleaningUp],
              handler: (e, handlerOptions) => {
                const c = handlerOptions.context.get();
                if (!acceptsQuality(c, e.payload)) {
                  handlerOptions.context.set(withWaitingQuality(c, e.payload));
                  return {};
                }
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
              const left = leaveQueue({
                context: c,
                leaves: (v) => v.id === e.payload.id,
                reason: "cancelled",
              });
              handlerOptions.context.set(left.context);
              return { emit: left.emit };
            },
          })
          /** While restarting, a quality switch only changes the quality; the shrink starts after the cleanup. After the save or a cancel, it changes nothing. */
          .on(qualityPicked, {
            to: [],
            handler: (e, handlerOptions) => {
              const c = handlerOptions.context.get();
              if (!c.restarting || !acceptsQuality(c, e.payload)) {
                handlerOptions.context.set(withWaitingQuality(c, e.payload));
                return {};
              }
              handlerOptions.context.set({ ...c, quality: e.payload.quality });
              return {};
            },
          });

        for (const at of [checking, shrinking, saving, cleaningUp]) {
          m.state(at)
            /** The right to add to one album was lost: its waiting videos are not added, and the current one is cleaned up when it was for that album. Videos for other albums go on. */
            .on(addRightLost, {
              to: [cleaningUp],
              handler: (e, handlerOptions) => {
                const { folderId } = e.payload;
                const c = withoutRetries(handlerOptions.context.get(), e.payload);
                const left = leaveQueue({
                  context: c,
                  leaves: (v) => v.folderId === folderId,
                  reason: "addRightLost",
                });
                /** A video being cleaned up already has its outcome, unless it was about to restart. */
                const hasOutcome = at === cleaningUp && !c.restarting;
                if (c.current?.folderId !== folderId || hasOutcome) {
                  handlerOptions.context.set(left.context);
                  return { emit: left.emit };
                }
                const ended = endCurrent(left.context, "addRightLost");
                const emit = [...left.emit, ...ended.emit];
                handlerOptions.context.set({ ...ended.context, restarting: false });
                return at === cleaningUp ? { emit } : { state: cleaningUp, emit };
              },
            });
        }

        for (const at of [
          nothingToAdd,
          waitingForPhotos,
          checking,
          shrinking,
          saving,
          cleaningUp,
        ]) {
          m.state(at)
            /** A marker from the last run means that video was open when the app was killed: it is recorded as not added, and nothing starts. */
            .on(markerFound, {
              to: [],
              handler: (e, handlerOptions) => {
                const ended = recordNotAdded(handlerOptions.context.get(), {
                  videos: [e.payload.video],
                  reason: "closedWhileAdding",
                });
                handlerOptions.context.set(ended.context);
                return { emit: ended.emit };
              },
            })
            /** An ended video is closed; what is being added goes on. */
            .on(dismissPressed, {
              to: [],
              handler: (e, handlerOptions) => {
                const c = handlerOptions.context.get();
                handlerOptions.context.set(withoutDismissed(c, e.payload));
                return {};
              },
            });
        }

        m.state(checking)
          /** A switch while a video is checked only changes the quality; the shrink has not started. */
          .on(qualityPicked, {
            to: [],
            handler: (e, handlerOptions) => {
              const c = handlerOptions.context.get();
              if (!acceptsQuality(c, e.payload)) {
                handlerOptions.context.set(withWaitingQuality(c, e.payload));
                return {};
              }
              handlerOptions.context.set({ ...c, quality: e.payload.quality });
              return {};
            },
          })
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
          /** The first interruption starts the same video again from the check, keeping its quality. After a second one it is not added, the person can retry it, and the next video starts. */
          .on(interrupted, {
            to: [checking, cleaningUp],
            handler: (_e, handlerOptions) => {
              const c = handlerOptions.context.get();
              if (c.interruptions === 0) {
                handlerOptions.context.set({
                  ...c,
                  ...emptyJob,
                  copyRefused: c.copyRefused,
                  interruptions: 1,
                });
                return { state: checking };
              }
              const ended = endCurrent(c, "interrupted");
              handlerOptions.context.set(ended.context);
              return { state: cleaningUp, emit: ended.emit };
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
            sends: [progressed, shrunk, interrupted, shrinkFailed],
            fn: ({ signal, emit, context }) => {
              const c = context.get();
              if (!c.current) return;
              port
                .shrink({
                  video: c.current,
                  quality: c.quality,
                  copy: c.copyRefused ? "refused" : "allowed",
                  signal,
                  progress: (p) => {
                    if (!signal.aborted) emit(progressed.create({ progress: p }));
                  },
                })
                .then(
                  (result) => {
                    if (signal.aborted) return;
                    if ("file" in result) emit(shrunk.create({ file: result.file }));
                    else if ("interrupted" in result) emit(interrupted.create());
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
              const video = c.current;
              if (!video) return { state: cleaningUp };
              handlerOptions.context.set({
                ...c,
                outcomes: [...c.outcomes, { video, added: true, ...posterOf(c.temp) }],
              });
              return { state: cleaningUp, emit: [videoAdded.create({ id: video.id })] };
            },
          })
          /** The album refused the copy of the picked file: the video is shrunk after all. */
          .on(copyRefused, {
            to: [shrinking],
            handler: (_e, handlerOptions) => {
              handlerOptions.context.set({
                ...handlerOptions.context.get(),
                copyRefused: true,
                temp: undefined,
                progress: 0,
              });
              return { state: shrinking };
            },
          })
          /** Nothing was written: the temporary file is cleaned up and the video is not added. */
          .on(saveFailed, {
            to: [cleaningUp],
            handler: (e, handlerOptions) => {
              const ended = endCurrent(handlerOptions.context.get(), e.payload.reason);
              handlerOptions.context.set(ended.context);
              return { state: cleaningUp, emit: ended.emit };
            },
          })
          /** Writes the shrunk file to the album in one write; the entry appears last. */
          .effect({
            name: "saving",
            sends: [saved, copyRefused, saveFailed],
            fn: ({ signal, emit, context }) => {
              const c = context.get();
              if (!c.current || c.temp === undefined) return;
              const { current: video, temp: file, quality } = c;
              port.save({ video, file, quality, signal }).then(
                (result) => {
                  if (signal.aborted) return;
                  if ("added" in result) emit(saved.create());
                  else if ("copyRefused" in result) emit(copyRefused.create());
                  else emit(saveFailed.create({ reason: result.reason }));
                },
                () => {
                  if (!signal.aborted) emit(saveFailed.create({ reason: "writeFailed" }));
                },
              );
            },
          });

        m.state(cleaningUp)
          /** The temporary files are gone: a restart shrinks the same video again at its new quality; otherwise the next video starts, or the job rests. */
          .on(cleanedUp, {
            to: [checking, nothingToAdd, shrinking, waitingForPhotos],
            handler: (_e, handlerOptions) => {
              const c = handlerOptions.context.get();
              if (c.restarting) {
                handlerOptions.context.set({ ...c, temp: undefined, restarting: false });
                return { state: shrinking };
              }
              const next = takeNext(c);
              handlerOptions.context.set(next.context);
              return { state: next.state };
            },
          })
          /** Waits for the current video's work to stop and removes its shrunk copy. A failed cleanup still counts as done. */
          .effect({
            name: "cleaningUp",
            sends: [cleanedUp],
            fn: ({ signal, emit, context }) => {
              function done() {
                if (!signal.aborted) emit(cleanedUp.create());
              }
              const { current: video, temp: file } = context.get();
              if (!video) return done();
              port.cleanUp({ video, file }).then(done, done);
            },
          });
      },
    });
  },
});

/** Whether work still runs for the current video. While it is cleaned up it has already ended, unless it restarts. */
export function isRunning(snapshot: Snapshot<AddVideoContext>): boolean {
  const { current, restarting } = snapshot.context;
  if (!current) return false;
  return restarting || snapshot.path[0] !== cleaningUp.name;
}
