export interface ErrorReportInput {
  /** The message as the person saw it. */
  raw: string;
  /** The plugin call that failed, as `plugin/event`. */
  call?: string;
  /** When it failed, in epoch milliseconds. */
  at?: number;
  /** The app version people see in the store. */
  version: string;
  userAgent: string;
}

const inviteLink = /(?:https:\/\/anderscan\.github\.io\/justus\/join\/|justus:\/\/join)\S*/g;
const hexKey = /[0-9a-fA-F]{32,}/g;
/** base64, with or without padding, and base32; it holds a digit, so a long path or word is left alone. */
const longKey = /(?<![A-Za-z0-9+/_-])(?=[A-Za-z+/_-]*\d)[A-Za-z0-9+/_-]{40,}={0,2}/g;
const ipv4 = /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/g;
const ipv6 =
  /(?<![\w:])(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}(?![\w:])|(?<![\w:])(?:[0-9a-fA-F]{0,4}:){1,7}:(?:[0-9a-fA-F]{0,4}(?::[0-9a-fA-F]{1,4})*)?(?:%\w+)?(?![\w:])/g;
/** A path on the phone, up to its last file ending: folders and files are often named after people and albums. */
const homePath =
  /\/(?:Users|home|(?:private\/)?var\/mobile|data\/(?:user|data)|storage\/emulated)\/(?:[^\n"'`]*\.[A-Za-z0-9]{2,5}\b|[^\s"'`]*)/g;

/** Hides what should not be pasted in public: invite links, keys, addresses and home folders. */
function redact(raw: string): string {
  return raw
    .replace(inviteLink, "[invite link]")
    .replace(homePath, "[path]")
    .replace(hexKey, "[key]")
    .replace(longKey, "[key]")
    .replace(ipv4, "[address]")
    .replace(ipv6, "[address]");
}

/** The text a person copies into a bug report: the redacted message and the context needed to find it. */
export function errorReport(input: ErrorReportInput): string {
  const message = redact(input.raw);
  const lines = [`Error: ${message}`];
  if (input.call !== undefined) lines.push(`Call: ${input.call}`);
  if (input.at !== undefined) lines.push(`Time: ${new Date(input.at).toISOString()}`);
  lines.push(`Justus: ${input.version}`, `Browser: ${input.userAgent}`);
  return lines.join("\n");
}
