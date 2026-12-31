/**
 * Counts what a person's computer does for them while it runs. Counting a block only adds to a number in memory; the
 * rest waits for {@link SETTLE_MS}, and the disk for {@link SAVE_MS}. Decides nothing: no photo is kept or sent for it.
 */
import type { KeptJsonFile } from "../kept-json-file";
import type { P2pLog } from "../p2p-log";
import type { SentBlock } from "../ports/drive-store";
import {
  type ActivityLog,
  currentLog,
  type Happening,
  NO_ACTIVITY,
  withHappening,
} from "./activity-log";

/** What was counted shows at most this much later. */
export const SETTLE_MS = 10_000;
/** The file is written at most this often, and once more when the app ends. */
export const SAVE_MS = 60_000;

export interface ActivityRecorderPorts {
  kept: KeptJsonFile<ActivityLog>;
  /** The person whose computer this is, in lower-case hex; undefined on a phone, on a computer that is nobody's and on one its person removed. */
  owner(): string | undefined;
  /** The id of the album a drive is in; undefined for a drive that is no album's. */
  albumOf(driveKey: string): string | undefined;
  /** The person at the other end of the connection with this key; undefined before they proved who they are. */
  personOf(peerKey: string): string | undefined;
  /** Something new can be shown. */
  changed(): void;
  now(): number;
  log: P2pLog;
}

export interface ActivityRecorder {
  /** Call once this device knows whose it is. Until then nothing but blocks is counted. */
  start(): void;
  /** Called for each block that goes out, so it is cheap. */
  blockSent(block: SentBlock): void;
  /** Something else was done. */
  happened(happening: Happening): void;
  /** Whose computer this is may have changed. */
  ownerMayHaveChanged(): void;
  /** What was counted for the person whose computer this is now, the blocks of the last seconds included; undefined when it is nobody's. */
  read(): ActivityLog | undefined;
  /** Saves what is not on the disk yet. */
  close(): void;
}

interface Sum {
  album: string;
  person: string;
  bytes: number;
}

interface WaitOptions {
  run: () => void;
}

/** The app and a test can end while it waits. */
function wait(ms: number, options: WaitOptions): ReturnType<typeof setTimeout> {
  const timer = setTimeout(options.run, ms);
  timer.unref?.();
  return timer;
}

export function createActivityRecorder(ports: ActivityRecorderPorts): ActivityRecorder {
  const { kept } = ports;
  /** What went out since it was last put in the log, by drive and connection. */
  const sums = new Map<string, Sum>();
  let log: ActivityLog = NO_ACTIVITY;
  let isStarted = false;
  let isClosed = false;
  let isUnsaved = false;
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;

  /** What cannot be written now is tried again after the next change. */
  function save(): void {
    clearTimeout(saveTimer);
    saveTimer = undefined;
    try {
      kept.save(log);
      isUnsaved = false;
    } catch (error: unknown) {
      ports.log("error", { where: "activity.save", err: String(error) });
    }
  }

  function add(happening: Happening): void {
    log = withHappening(log, { happening, now: ports.now() });
    isUnsaved = true;
    saveTimer ??= wait(SAVE_MS, { run: save });
  }

  /** The count is one person's: for anybody else it starts again, and for nobody nothing of it stays on the disk. */
  function followOwner(): boolean {
    const owner = ports.owner() ?? NO_ACTIVITY.owner;
    if (log.owner !== owner) {
      sums.clear();
      log =
        owner === NO_ACTIVITY.owner ? NO_ACTIVITY : { ...NO_ACTIVITY, owner, since: ports.now() };
      isUnsaved = true;
      save();
    }
    return owner !== NO_ACTIVITY.owner;
  }

  /** Puts the sums in the log. False when there is nobody to count for. */
  function settle(): boolean {
    if (!isStarted) return false;
    const isCounting = followOwner();
    const sent = [...sums.values()];
    sums.clear();
    if (!isCounting) return false;
    for (const { album, person, bytes } of sent) add({ kind: "sent", album, person, bytes });
    return true;
  }

  function settleSoon(): void {
    settleTimer ??= wait(SETTLE_MS, {
      run() {
        settleTimer = undefined;
        if (settle()) ports.changed();
      },
    });
  }

  return {
    start() {
      if (isStarted || isClosed) return;
      log = kept.load();
      isStarted = true;
      followOwner();
    },
    blockSent(block) {
      if (isClosed) return;
      const { driveKey, peerKey, bytes } = block;
      const key = `${driveKey} ${peerKey}`;
      const sum = sums.get(key);
      if (sum !== undefined) {
        sum.bytes += bytes;
        return;
      }
      // Asked now, as the connection can be gone by the time the sum is put in the log.
      const album = ports.albumOf(driveKey);
      const person = ports.personOf(peerKey);
      if (album === undefined || person === undefined) return;
      sums.set(key, { album, person, bytes });
      settleSoon();
    },
    happened(happening) {
      const isCounting = !isClosed && isStarted && followOwner();
      if (!isCounting) return;
      add(happening);
      settleSoon();
    },
    ownerMayHaveChanged() {
      if (isStarted && !isClosed) followOwner();
    },
    read() {
      if (isClosed || !settle()) return undefined;
      return currentLog(log, { now: ports.now() });
    },
    close() {
      if (isClosed) return;
      settle();
      clearTimeout(settleTimer);
      if (isUnsaved) save();
      isClosed = true;
    },
  };
}
