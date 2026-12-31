/**
 * The phone build's stand-in for `start-video-worker.ts`. Android and iOS shrink videos
 * natively and never start this worker, so the stub only fails loudly if that changes.
 */
export function startVideoWorker(sessionId: string): Worker {
  throw new Error(`the phone build has no browser video encoder (session ${sessionId})`);
}
