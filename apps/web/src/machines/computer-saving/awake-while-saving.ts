import type { ComputersSummary } from "@justus/core";

/**
 * Whether the screen stays on while a phone saves. A computer saves with its screen off, so it is false there.
 * It is also false when nothing comes: no owner, shut out or starting over, no saving, phone not connected, full, or nothing left.
 */
export function staysAwake(summary: ComputersSummary): boolean {
  if (summary.isComputer) return false;
  const owner = summary.owner;
  const isOwnerUsable = owner !== undefined && !owner.isShutOut && !owner.willStartOver;
  if (!isOwnerUsable) return false;
  const saving = summary.saving;
  const isSavingRunning = saving !== undefined && saving.isPhoneConnected && !saving.isFull;
  if (!isSavingRunning) return false;
  return saving.photosLeft !== 0 || saving.albumsLeft !== 0;
}

export interface AwakeWhileSavingPorts {
  /** Keeps the screen on until the answered function is called. */
  keepScreenAwake(): () => void;
}

export interface AwakeWhileSaving {
  /** The computers were read. Called each second while their page shows, and with each change. */
  read(summary: ComputersSummary): void;
}

/**
 * Keeps an added phone's screen on while it saves. It asks for the screen on once per stretch of true reads;
 * the first false read ends that stretch and releases the screen.
 */
export function createAwakeWhileSaving(ports: AwakeWhileSavingPorts): AwakeWhileSaving {
  let release: (() => void) | undefined;
  return {
    read(summary) {
      if (staysAwake(summary)) {
        if (!release) release = ports.keepScreenAwake();
      } else if (release) {
        release();
        release = undefined;
      }
    },
  };
}
