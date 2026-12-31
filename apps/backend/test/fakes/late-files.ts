/** Files that are not on a phone yet, read as a real drive reads them: with a limit the read gives up, and without one it waits. */
import type { Drive, DriveStore } from "../../src/ports/drive-store.ts";
import type { FakeStoreDeps } from "./fake-store-deps.ts";

export interface LateFiles {
  paths: readonly string[];
  /** Done once the files are here. */
  until: Promise<void>;
  /** This drive has all of its files. */
  except?: string;
  /** A read that asks other phones waits past its limit too, so that the test decides when it ends. */
  isWithoutLimits?: boolean;
  /** No read of them ends before `until`, not even one that only looks at what is here: a disk that hangs. */
  isStuck?: boolean;
}

/** A read with a shorter limit only looks at what is here. */
const ASKS_PHONES_MS = 100;

/** These files of every drive the phone opens come late. */
export function makeLate(deps: FakeStoreDeps, late: LateFiles): void {
  const { drives } = deps;
  const { paths, until, except, isWithoutLimits, isStuck } = late;
  let isHere = false;
  void until.then(() => {
    isHere = true;
  });
  const open = drives.open.bind(drives);
  drives.open = async (...args: Parameters<DriveStore["open"]>) => {
    const opened = await open(...args);
    const [, drive] = opened;
    if (!drive || drive.key === except) return opened;
    const read = drive.readSmall.bind(drive);
    drive.readSmall = async (...asked: Parameters<Drive["readSmall"]>) => {
      const [path, , options] = asked;
      if (!paths.includes(path) || isHere) return read(...asked);
      const asksPhones = options?.wait !== false && (options?.timeoutMs ?? 0) >= ASKS_PHONES_MS;
      const waitsOn = isWithoutLimits && asksPhones;
      if (options === undefined || isStuck || waitsOn) await until;
      else if (options.wait !== false) await Promise.race([until, sleep(options.timeoutMs)]);
      if (isHere) return read(...asked);
      if (options?.older === false) {
        throw Object.assign(new Error(`${path} is not here`), { code: "REQUEST_TIMEOUT" });
      }
      return undefined;
    };
    return opened;
  };
}

/** `opened` is done once `open` is called. */
export function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
