/**
 * The word of a new phone that took the Admin's place: from now on the lists of the album are on this drive.
 * The lost phone cannot say so itself. Decision in docs/adr/0011-a-lost-phone.md, rule 10.
 */
import type { VerifyOptions } from "../devices/device-texts";
import { isHexKey, type Signed } from "../membership/records";
import { readSigned, type SignedKind, writeSigned } from "../membership/signed-texts";
import type { DriveStore, OpenResult } from "../ports/drive-store";

export type AdminDriveText = {
  v: 1;
  /** The discovery key of the album's share key: the word never gives the share key away. */
  album: string;
  /** The identity of the Admin's phone before. */
  old: string;
  /** The drive that phone kept the lists on. */
  from: string;
  /** The identity of the new phone. */
  phone: string;
  /** Its drive, which has the lists from now on. */
  drive: string;
};

/** The word, and what it says. */
export type AdminWord = { said: AdminDriveText; signed: Signed };

type Sign = DriveStore["signAsIdentity"];

function keyOf(value: unknown): string | undefined {
  return typeof value === "string" && isHexKey(value) ? value.toLowerCase() : undefined;
}

const ADMIN_DRIVE: SignedKind<AdminDriveText> = {
  name: "word about the Admin's drive",
  label: "justus-admin-drive/v1:",
  parse(raw) {
    const album = keyOf(raw.album);
    const old = keyOf(raw.old);
    const from = keyOf(raw.from);
    const phone = keyOf(raw.phone);
    const drive = keyOf(raw.drive);
    if (album === undefined || old === undefined || from === undefined) return undefined;
    if (phone === undefined || drive === undefined) return undefined;
    const isAnother = old !== phone && from !== drive;
    return isAnother ? { v: 1, album, old, from, phone, drive } : undefined;
  },
};

export async function writeAdminDrive(
  sign: Sign,
  text: AdminDriveText,
): Promise<OpenResult<AdminWord>> {
  const [error, signed] = await writeSigned(ADMIN_DRIVE, { sign, text });
  return error ? [error, null] : [null, { said: text, signed }];
}

/** The word, or undefined unless the new phone it names signed it. */
export function readAdminDrive(signed: Signed, options: VerifyOptions): AdminWord | undefined {
  const { verify } = options;
  const said = readSigned(ADMIN_DRIVE, { signed, verify, signerOf: ({ phone }) => phone });
  return said && { said, signed };
}
