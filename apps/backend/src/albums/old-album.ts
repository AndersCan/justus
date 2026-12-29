/**
 * Albums made with Justus 0.6.0 or older that never got a key only the people in them hold: those without an album
 * key, and those handed to a new Admin, as the Admin before still has the key. 1.x moved both to a new key. One it did
 * not move can only be looked at: nothing goes to or comes from anybody, and nothing in it is deleted.
 */
import { PhotoError } from "../photo-error";
import { asItIsHere } from "../photos/gallery";
import type { Drive } from "../ports/drive-store";

/** What tells such an album, in its saved record. */
export interface OldAlbumRecord {
  albumKeys?: readonly unknown[];
  /** Album keys that were saved and cannot be read: the album has one. */
  damagedAlbumKeys?: unknown;
  keyring?: string;
  earlier?: readonly { keyId?: string }[];
  /** The drives of its Admins, oldest first: two or more once it was handed over. */
  adminChain?: readonly string[];
  /** This phone handed it over, and had not left it yet. */
  handover?: { written: true };
}

function hasAlbumKey(record: OldAlbumRecord): boolean {
  return Boolean(
    record.keyring ||
    record.albumKeys?.length ||
    record.damagedAlbumKeys ||
    record.earlier?.some(({ keyId }) => keyId !== undefined),
  );
}

export function isOldAlbum(record: OldAlbumRecord): boolean {
  const wasHandedOver = (record.adminChain?.length ?? 0) > 1 || record.handover !== undefined;
  return !hasAlbumKey(record) || wasHandedOver;
}

function refuse(): Error {
  return new Error(PhotoError.OLD_ALBUM);
}

function rejected(): Promise<never> {
  return Promise.reject(refuse());
}

/** The drive with what this phone has of it: reads ask nobody, and every write is refused. */
export function onlyToLookAt(drive: Drive): Drive {
  return {
    ...asItIsHere(drive),
    // Kept in this phone's file, so it must be a real one.
    version: () => drive.version(),
    writeStream: () => {
      throw refuse();
    },
    put: rejected,
    del: rejected,
    clear: rejected,
    clearWhenIdle: rejected,
    clearEveryVersion: () => Promise.resolve([refuse(), null]),
    keepOnly: () => Promise.resolve([refuse(), null]),
    clearDeleted: () => Promise.resolve([refuse(), null]),
    fetchIndex: () => Promise.resolve("nothing"),
    onChange: () => () => {},
  };
}
