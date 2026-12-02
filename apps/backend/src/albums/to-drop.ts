import { isHexKey, isTextJSON, peerName } from "../membership/records.ts";

/** Phones that had a deleted album and have not said they dropped it, by album drive key of the person. Admin's phone only; never sent. */
export type ToDrop = Record<string, { name: string; identity: string }>;

interface SavedToDrop {
  [key: string]: unknown;
}

/** A saved `toDrop`, without entries no phone could take off again. */
export function parseToDrop(saved: SavedToDrop): ToDrop {
  const phones: ToDrop = {};
  for (const [key, phone] of Object.entries(saved)) {
    if (!isTextJSON(phone)) continue;
    const { name, identity } = phone;
    if (typeof identity !== "string" || !isHexKey(identity)) continue;
    phones[key] = { name: peerName(name, ""), identity };
  }
  return phones;
}

/** `toDrop` without the phones proven to be `identity`; undefined once empty. */
export function withoutDropped(toDrop: ToDrop | undefined, identity: string): ToDrop | undefined {
  const left = Object.entries(toDrop ?? {}).filter(([, phone]) => phone.identity !== identity);
  return left.length > 0 ? Object.fromEntries(left) : undefined;
}
