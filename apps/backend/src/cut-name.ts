interface CutNameOptions {
  /** Longest result, in UTF-16 units: what `maxlength` on a name field counts. */
  max: number;
}

/** The start of `name`, never ending in half an emoji. */
export function cutName(name: string, options: CutNameOptions): string {
  return name.slice(0, options.max).replace(/[\uD800-\uDBFF]$/, "");
}
