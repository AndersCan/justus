import { expect, it } from "vite-plus/test";
import type { Drive } from "../ports/drive-store";
import { lockedDrive } from "../albums/locked-drive";
import { freezableDrive } from "./frozen-drive";

const PATH = "/members.json";

/** A drive with one file, whose text is its version. */
function driveAt(version: () => number): Drive {
  return {
    ...lockedDrive({ key: "ab".repeat(32), discoveryKey: "cd".repeat(32) }),
    version,
    has: async () => true,
    readSmall: async () => `v${version()}`,
  };
}

function setup() {
  const state = { version: 0, frozenAt: undefined as number | undefined, opens: true };
  const opened: number[] = [];
  const saved: number[] = [];
  const { drive, mayHaveChanged } = freezableDrive(
    driveAt(() => state.version),
    {
      frozenAt: () => state.frozenAt,
      save(version) {
        state.frozenAt = version;
        saved.push(version);
      },
      isAgreed: () => false,
      async openAt(version) {
        opened.push(version);
        if (!state.opens) throw new Error("nobody has it");
        return driveAt(() => version);
      },
      release: () => {},
    },
  );
  const read = () => drive.readSmall(PATH, 1_000);
  return { drive, mayHaveChanged, state, opened, saved, read };
}

it("reads the version from when the phone was lost, saved once, and the newest after a no", async () => {
  const { state, saved, read, mayHaveChanged } = setup();
  state.version = 3;
  expect(await read()).toBe("v3");
  state.frozenAt = 0;
  mayHaveChanged();
  state.version = 4;
  expect(await read()).toBe("v3");
  state.version = 5;
  mayHaveChanged();
  expect(await read()).toBe("v3");
  expect(saved).toEqual([3]);
  state.frozenAt = undefined;
  expect(await read()).toBe("v5");
});

it("keeps the first version that comes when nothing was here yet", async () => {
  const { state, saved, read } = setup();
  state.frozenAt = 0;
  await read();
  state.version = 2;
  expect(await read()).toBe("v2");
  state.version = 3;
  expect(await read()).toBe("v2");
  expect(saved).toEqual([2]);
});

it("never reads the newest version when the saved one does not open, and tries again", async () => {
  const { state, read, opened } = setup();
  Object.assign(state, { version: 9, frozenAt: 3, opens: false });
  await expect(read()).rejects.toThrow("nobody has it");
  state.opens = true;
  expect(await read()).toBe("v3");
  expect(opened).toEqual([3, 3]);
});

it("opens the saved version once for all reads", async () => {
  const { drive, state, opened } = setup();
  Object.assign(state, { version: 9, frozenAt: 3 });
  await Promise.all(Array.from({ length: 20 }, () => drive.has(PATH)));
  expect(opened).toEqual([3]);
});
