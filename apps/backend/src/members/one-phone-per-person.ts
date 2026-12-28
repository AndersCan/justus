/** Somebody who lost a phone has a drive in the album for each of their phones, and is one person. */

/** An entry of a list of the album's people. */
interface Listed {
  key: string;
  /** This device's own entry. */
  self?: boolean;
  admin?: boolean;
}

export interface OnePhoneOptions {
  /** Who holds that drive; undefined when that is not known. */
  personOf(key: string): string | undefined;
  /** Whether it is the drive of the phone that speaks for them now. */
  isOfPhoneNow(key: string): boolean;
  /** Whether the phone with that drive was refused: it is nobody in the album. */
  isRefused(key: string): boolean;
}

function rankOf(entry: Listed, options: OnePhoneOptions): number {
  if (entry.self) return 0;
  if (entry.admin) return 1;
  return options.isOfPhoneNow(entry.key) ? 2 : 3;
}

/** One entry for each person, where their first one was. An entry of nobody known stays. */
export function onePhonePerPerson<Entry extends Listed>(
  entries: readonly Entry[],
  options: OnePhoneOptions,
): Entry[] {
  const byPerson = new Map<string, Entry>();
  for (const entry of entries) {
    if (!entry.self && options.isRefused(entry.key)) continue;
    const person = options.personOf(entry.key) ?? entry.key;
    const before = byPerson.get(person);
    const isBetter = before === undefined || rankOf(entry, options) < rankOf(before, options);
    if (isBetter) byPerson.set(person, entry);
  }
  return [...byPerson.values()];
}
