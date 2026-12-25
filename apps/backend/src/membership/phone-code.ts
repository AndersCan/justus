/** A person on an album's lists, as far as adding somebody by their phone's code goes. */
export interface ListedPerson {
  key: string;
  viewer: boolean;
}

export interface PhoneCodeOptions {
  /** Everybody in the album, this phone's own person included. */
  people: ListedPerson[];
  /** This phone's identity. */
  self: string;
  /** Whose drive a code names, by the signed device file read from that drive. Undefined when not proven. */
  identityOf: (key: string) => string | undefined;
}

export type PhoneCodeHolder =
  | { kind: "thisPhone" }
  | { kind: "collaborator" }
  /** `key` is their drive in this album, which the code need not be. */
  | { kind: "viewer"; key: string }
  | { kind: "notInAlbum"; identity: string }
  /** Nothing proves whose phone it is, so the album's key can be given to nobody. */
  | { kind: "unknown" };

/** Who the phone with `code` belongs to, seen from one album. A code is the phone's drive in any of its albums. */
export function holderOfPhoneCode(code: string, options: PhoneCodeOptions): PhoneCodeHolder {
  const { people, self, identityOf } = options;
  const identity = identityOf(code);
  if (identity === self) return { kind: "thisPhone" };
  const places = people.filter(({ key }) => {
    return key === code || (identity !== undefined && identityOf(key) === identity);
  });
  const [place] = places;
  if (places.some(({ viewer }) => !viewer)) return { kind: "collaborator" };
  if (place) return { kind: "viewer", key: place.key };
  return identity === undefined ? { kind: "unknown" } : { kind: "notInAlbum", identity };
}
