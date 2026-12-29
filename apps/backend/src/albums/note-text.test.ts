import { expect, it } from "vite-plus/test";
import type { Drive } from "../ports/drive-store";
import { readNoteText } from "./note-text";

const PATH = "/left.json";

/** A drive that has only what `read` says, for a plain read and for one of the newest version. */
function driveOf(read: { plain: () => string | undefined; newest: () => string | undefined }) {
  const readSmall: Drive["readSmall"] = async (_path, _maxBytes, options) =>
    options?.older === false ? read.newest() : read.plain();
  return { readSmall } as Drive;
}

function fail(): never {
  throw new Error("too slow");
}

it.each([
  { name: "a note that is there", plain: () => "{}", newest: fail, says: [null, "{}"] },
  {
    name: "none, and the newest version is here",
    plain: () => undefined,
    newest: () => undefined,
    says: [null, undefined],
  },
  {
    name: "one that comes with the newest version",
    plain: () => undefined,
    newest: () => "{}",
    says: [null, "{}"],
  },
  {
    name: "missing, but the newest version is not here",
    plain: () => undefined,
    newest: fail,
    says: [{ reason: "too slow" }, null],
  },
  { name: "a read that fails", plain: fail, newest: fail, says: [{ reason: "too slow" }, null] },
])("tells a missing note from one that did not arrive: $name", async ({ plain, newest, says }) => {
  const drive = driveOf({ plain, newest });
  expect(await readNoteText(drive, { path: PATH, timeoutMs: 10 })).toEqual(says);
});
