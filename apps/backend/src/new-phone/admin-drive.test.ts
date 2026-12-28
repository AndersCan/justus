import { beforeAll, describe, expect, it } from "vite-plus/test";
import { addFakeNode, createFakeDriveStore, createFakeHub } from "../../test/fakes/fake-world";
import type { Signed } from "../membership/records";
import type { DriveStore } from "../ports/drive-store";
import { type AdminDriveText, readAdminDrive, writeAdminDrive } from "./admin-drive";

const hub = createFakeHub();
let fresh: DriveStore;
let thief: DriveStore;
let said: AdminDriveText;

beforeAll(async () => {
  [fresh, thief] = [0, 1].map(() => createFakeDriveStore({ hub, node: addFakeNode(hub) }));
  said = {
    v: 1,
    album: "a".repeat(64),
    old: "b".repeat(64),
    from: "c".repeat(64),
    phone: (await fresh.openOwn()).key.toLowerCase(),
    drive: "d".repeat(64),
  };
});

const { verifyIdentity: verify } = createFakeDriveStore({ hub, node: addFakeNode(hub) });

async function signedBy(signer: DriveStore, text: AdminDriveText): Promise<Signed> {
  const [error, word] = await writeAdminDrive((message) => signer.signAsIdentity(message), text);
  if (error) throw error;
  return word.signed;
}

describe("the word about the Admin's drive", () => {
  it("reads what the new phone signed", async () => {
    const signed = await signedBy(fresh, said);
    expect(readAdminDrive(signed, { verify })).toEqual({ said, signed });
  });

  it("is nothing when another phone signed it, or when it was changed", async () => {
    expect(readAdminDrive(await signedBy(thief, said), { verify })).toBeUndefined();
    const signed = await signedBy(fresh, said);
    const text = signed.text.replaceAll("d".repeat(64), "e".repeat(64));
    expect(readAdminDrive({ ...signed, text }, { verify })).toBeUndefined();
  });

  it("is not written when it goes nowhere, or a key in it is none", async () => {
    const wrong = [
      { ...said, drive: said.from },
      { ...said, old: said.phone },
      { ...said, album: "album" },
    ];
    for (const text of wrong) await expect(signedBy(fresh, text)).rejects.toThrow("wrong field");
  });
});
