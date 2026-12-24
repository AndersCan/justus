import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { createHyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { checkNote, makeNote, parseNote } from "../src/albums/membership-note.ts";
import { makeTmpDir } from "./tmp-dirs.ts";

const ALBUM = "a".repeat(64);
const BEN = "c".repeat(64);

it("a note signed by a real drive store checks for its signer only, and only unchanged", async () => {
  const dir = makeTmpDir("membership-note-");
  const stores = ["admin", "member"].map((name) => createHyperDriveStore(join(dir, name)));
  try {
    const [admin, member] = await Promise.all(
      stores.map(async (drives) => ({ drives, identity: (await drives.openOwn()).key })),
    );
    const [error, note] = await makeNote(
      { album: ALBUM, identity: BEN, state: "in", counter: 3, at: 5000 },
      { sign: (message) => admin.drives.signAsIdentity(message) },
    );
    if (error) throw error;
    const errorAt = (phone: typeof admin, asked = note) =>
      checkNote(asked, {
        album: ALBUM,
        admin: phone.identity,
        verify: phone.drives.verifyIdentity.bind(phone.drives),
      })[0];
    expect(parseNote(JSON.stringify(note))).toEqual([null, note]);
    expect(errorAt(admin)).toBeNull();
    expect(errorAt(member)).toBeInstanceOf(Error);
    expect(errorAt(admin, { ...note, state: "out" })).toBeInstanceOf(Error);
  } finally {
    await Promise.all(stores.map((store) => store.close()));
  }
});
