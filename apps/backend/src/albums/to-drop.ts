/** Phones that had a deleted album and have not said they dropped it, by album drive key of the person. Admin's phone only; never sent. */
export type ToDrop = Record<string, { name: string; identity?: string }>;

/** `toDrop` without the phones proven to be `identity`; undefined once empty. */
export function withoutDropped(toDrop: ToDrop | undefined, identity: string): ToDrop | undefined {
  const left = Object.entries(toDrop ?? {}).filter(([, phone]) => phone.identity !== identity);
  return left.length > 0 ? Object.fromEntries(left) : undefined;
}
