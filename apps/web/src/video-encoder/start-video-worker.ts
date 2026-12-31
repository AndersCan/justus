/** Starts the encoder's worker. The phone build replaces this file with a stub (see `phone-build.ts`). */
export function startVideoWorker(sessionId: string): Worker {
  return new Worker(new URL("./video-worker.ts", import.meta.url), {
    type: "module",
    name: sessionId,
  });
}
