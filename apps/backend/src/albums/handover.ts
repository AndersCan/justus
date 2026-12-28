/**
 * Handing an album to a new Admin (#824). The old Admin leaves `/admin.json` on
 * the drive that holds the lists; every phone follows it hop by hop and trusts
 * a hop only when the album's own lists and the next drive's identity agree.
 * Ports and records only.
 */
import type { Drive, IdentityProof, OpenResult } from "../ports/drive-store";
import {
  MAX_ADMIN_CHAIN,
  isEnrolled,
  isHexKey,
  isTextJSON,
  parseAdminNote,
  parseProofChain,
  parseRegistry,
  peerName,
  verifiedDeviceIdentity,
  type AdminNote,
  type DeviceIdentity,
  type HandoverPackage,
  type HandoverProof,
  type LinkTime,
  type Removal,
} from "../membership/records";
import { DRIVE_PATH_MEMBERS, MAX_PEER_JSON_BYTES } from "../membership/join.ts";
import { type P2pLog } from "../p2p-log.ts";
import type { AlbumResult } from "./albums";
import { DRIVE_PATH_DELETED } from "./lifecycle";

export const DRIVE_PATH_ADMIN = "/admin.json";

const READ_MS = 5_000;

export type FollowPorts = {
  open: (key: string) => Promise<OpenResult<Drive>>;
  /** Called for a drive `open` gave that is not taken as a hop. */
  release: (drive: Drive) => Promise<void>;
  verify: (proof: IdentityProof) => boolean;
  log: P2pLog;
};

/** Follows `/admin.json` from `from`. A hop is taken only when the next key is a Collaborator in the current lists, its `/device.json` verifies to the named identity, its `/members.json` reads, it is not in `chain` or already followed, and `chain` and the hops together stay under {@link MAX_ADMIN_CHAIN}. Stops at the first hop that fails; the caller tries again on the next change. `unsupported` is true when it stopped at a note of a newer version. The caller releases the hop drives. */
export async function followAdmin(
  ports: FollowPorts,
  options: { from: Drive; chain: readonly string[] },
): Promise<{ hops: Array<{ drive: Drive; next: AdminNote["next"] }>; unsupported: boolean }> {
  const hops: Array<{ drive: Drive; next: AdminNote["next"] }> = [];
  const seen = new Set(options.chain);
  let unsupported = false;
  let current = options.from;
  seen.add(current.key);
  while (options.chain.length + hops.length < MAX_ADMIN_CHAIN) {
    const note = parseAdminNote(
      await current.readSmall(DRIVE_PATH_ADMIN, MAX_PEER_JSON_BYTES, { timeoutMs: READ_MS }),
      () => {
        unsupported = true;
      },
    );
    if (!note || seen.has(note.next.key)) break;
    const listed = parseRegistry(
      (await current.readSmall(DRIVE_PATH_MEMBERS, MAX_PEER_JSON_BYTES, { timeoutMs: READ_MS })) ??
        null,
    );
    if (!isEnrolled(listed, note.next.key)) break;
    const [error, drive] = await ports.open(note.next.key);
    if (error) {
      ports.log("warn", { where: "followAdmin.open", err: error.message });
      break;
    }
    const device = verifiedDeviceIdentity(
      (await drive.readSmall("/device.json", MAX_PEER_JSON_BYTES, { timeoutMs: READ_MS })) ?? "",
      { driveKey: drive.key, verify: ports.verify },
    );
    const members = await drive.readSmall(DRIVE_PATH_MEMBERS, MAX_PEER_JSON_BYTES, {
      timeoutMs: READ_MS,
    });
    // A deleted album's drive keeps only its delete note, so that note stands for the checks.
    const deleted =
      (await drive.readSmall(DRIVE_PATH_DELETED, MAX_PEER_JSON_BYTES, { timeoutMs: READ_MS })) !==
      undefined;
    const verified =
      device.status === "verified" &&
      device.identityKey === note.next.identity &&
      members !== undefined;
    if (!verified && !deleted) {
      await ports.release(drive);
      break;
    }
    hops.push({ drive, next: note.next });
    seen.add(drive.key);
    current = drive;
  }
  return { hops, unsupported };
}

/**
 * Whether the Admin whose lists are on the drive handed the album on there. A note of a newer version counts.
 * Throws when that cannot be read yet.
 */
export async function hasHandedOn(drive: Drive): Promise<boolean> {
  const reading = { timeoutMs: READ_MS, older: false } as const;
  let isNewer = false;
  const text = await drive.readSmall(DRIVE_PATH_ADMIN, MAX_PEER_JSON_BYTES, reading);
  const note = parseAdminNote(text, () => {
    isNewer = true;
  });
  if (note === undefined) return isNewer;
  const members = await drive.readSmall(DRIVE_PATH_MEMBERS, MAX_PEER_JSON_BYTES, reading);
  return isEnrolled(parseRegistry(members ?? null), note.next.key);
}

/** What an Admin keeps while a handover is under way. */
export type SavedHandover = {
  to: { key: string; identity: string; name: string };
  at: number;
  written?: true;
  chains: Record<string, HandoverProof[]>;
};

/** The well-formed proof chains of an invite code to its links, keyed by code; malformed ones are left out. */
export function parseChains(value: Record<string, unknown>): Record<string, HandoverProof[]> {
  const chains: Record<string, HandoverProof[]> = {};
  for (const [code, chain] of Object.entries(value)) {
    const parsed = isHexKey(code) ? parseProofChain(chain) : undefined;
    if (parsed) chains[code] = parsed;
  }
  return chains;
}

/** A saved handover, or undefined when any part of it is malformed. */
export function parseSavedHandover(value: unknown): SavedHandover | undefined {
  if (!isTextJSON(value) || !isTextJSON(value.to) || !isTextJSON(value.chains)) return undefined;
  const { key, identity } = value.to;
  if (typeof key !== "string" || !isHexKey(key)) return undefined;
  if (typeof identity !== "string" || !isHexKey(identity)) return undefined;
  if (typeof value.at !== "number" || !Number.isFinite(value.at)) return undefined;
  const chains = parseChains(value.chains);
  if (Object.keys(chains).length !== Object.keys(value.chains).length) return undefined;
  return {
    to: {
      key: key.toLowerCase(),
      identity: identity.toLowerCase(),
      name: peerName(value.to.name, "Unknown device"),
    },
    at: value.at,
    ...(value.written === true ? { written: true as const } : {}),
    chains,
  };
}
