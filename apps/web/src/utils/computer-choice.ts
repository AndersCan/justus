import type { AlbumHelper, FolderSummary } from "@justus/core";

interface ComputerChoiceOptions {
  /** The person on the sheet. */
  identity: string;
  /** Every album on this phone, archived ones too. */
  albums: readonly FolderSummary[];
  /** The choice that is being saved now: an identity, or null for nobody. Missing when none is. */
  saving?: { identity: string | null };
}

/** Whether a person's computer takes requests while this phone is off. */
export interface ComputerChoice {
  /** "waiting" until it is ready in every album this phone runs where they can add photos. */
  state: "off" | "waiting" | "ready";
  /** Somebody else whose computer does it now. */
  other?: AlbumHelper;
}

interface IsSamePersonOptions {
  identity: string;
}

/** Identities compare in lower case, as the friends list does. */
function isSamePerson(identity: string | undefined, options: IsSamePersonOptions): boolean {
  return identity?.toLowerCase() === options.identity.toLowerCase();
}

/** The Admin picks one computer for all their albums, so the albums are read together. */
export function computerChoice(options: ComputerChoiceOptions): ComputerChoice {
  const { identity, albums, saving } = options;
  const helpers = albums.flatMap(({ helper }) => (helper ? [helper] : []));
  const own = helpers.filter((helper) => isSamePerson(helper.identity, { identity }));
  if (saving) {
    const isChosen = isSamePerson(saving.identity ?? undefined, { identity });
    return { state: isChosen ? "waiting" : "off" };
  }
  if (own.length > 0) {
    return { state: own.every(({ state }) => state === "ready") ? "ready" : "waiting" };
  }
  // The name is missing in an album where this phone does not know it.
  const other = helpers.find(({ name }) => name) ?? helpers[0];
  return other ? { state: "off", other } : { state: "off" };
}

/** The phone needs to have read who somebody is before it can pick their computer. */
export function isKnownIn(
  album: Pick<FolderSummary, "identities">,
  options: IsSamePersonOptions,
): boolean {
  return (album.identities ?? []).some((person) => isSamePerson(person.identity, options));
}
