import type { Clock } from "@mantaq/core";

type Timer = ReturnType<typeof setTimeout>;

/** Real time. Timers go by number, as Bare's own are objects. */
export function createRealClock(): Clock {
  const timers = new Map<number, Timer>();
  let lastId = 0;

  function keep(timer: Timer): number {
    lastId += 1;
    timers.set(lastId, timer);
    return lastId;
  }
  function clear(id: number): void {
    const timer = timers.get(id);
    timers.delete(id);
    clearTimeout(timer);
  }

  return {
    now: Date.now,
    setTimeout(ms, { cb }) {
      const id = keep(
        setTimeout(() => {
          timers.delete(id);
          cb();
        }, ms),
      );
      return id;
    },
    clearTimeout: clear,
    setInterval: (ms, { cb }) => keep(setInterval(cb, ms)),
    clearInterval(id) {
      clearInterval(timers.get(id));
      timers.delete(id);
    },
  };
}
