/**
 * Dev only (`slowlink=<kbit/s>`, set by the e2e hub's `--slow-link`): paces the bytes this
 * instance exchanges with its peers, so a test can give one phone a slow link. The bytes
 * really arrive later; nothing reports progress that did not happen. One pacer per
 * direction is shared by every connection, so the connections share the link.
 * Shipped apps never set it.
 */

export interface PacerOptions {
  kbitPerSecond: number;
  now?: () => number;
  schedule?: (task: () => void, options: ScheduleOptions) => void;
}

export interface ScheduleOptions {
  ms: number;
}

export interface SendOptions {
  bytes: number;
  deliver: () => void;
}

/** Delivers queued bytes in order, each no earlier than the link would have carried them. */
export interface Pacer {
  send(options: SendOptions): void;
}

interface Queued {
  at: number;
  deliver: () => void;
}

function defaultSchedule(task: () => void, options: ScheduleOptions): void {
  setTimeout(task, options.ms);
}

/** A pacer for one direction: each chunk takes `bytes * 8 / kbit` ms after the one before it. */
export function createPacer(options: PacerOptions): Pacer {
  const now = options.now ?? Date.now;
  const schedule = options.schedule ?? defaultSchedule;
  const msPerBit = 1 / options.kbitPerSecond;
  const queue: Queued[] = [];
  let freeAt = 0;
  let armed = false;

  function drain(): void {
    armed = false;
    while (queue.length > 0 && queue[0].at <= now()) queue.shift()?.deliver();
    arm();
  }

  function arm(): void {
    const next = queue[0];
    if (armed || next === undefined) return;
    armed = true;
    schedule(drain, { ms: Math.max(0, next.at - now()) });
  }

  return {
    send(sendOptions) {
      const start = Math.max(now(), freeAt);
      freeAt = start + sendOptions.bytes * 8 * msPerBit;
      queue.push({ at: freeAt, deliver: sendOptions.deliver });
      arm();
    },
  };
}
