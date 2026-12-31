/** Parses a `slowlink=` value: a whole number of kbit/s, at least 1. Undefined otherwise. */
export function parseSlowLink(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const kbit = Number(value);
  return Number.isInteger(kbit) && kbit >= 1 ? kbit : undefined;
}
