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
const base64Key = /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{40,}(?![A-Za-z0-9_-])/g;
const ipv4 = /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/g;
const ipv6 =
  /(?<![\w:])(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}(?![\w:])|(?<![\w:])(?:[0-9a-fA-F]{0,4}:){1,7}:(?:[0-9a-fA-F]{0,4}(?::[0-9a-fA-F]{1,4})*)?(?![\w:])/g;
const homePath = /\/(?:Users|home|var\/mobile|data\/user)(?:\/[^\s"'`]*)?/g;

/** Keeps only the last segment of a home or app-sandbox path; a bare home folder shows nothing. */
function keepFileName(path: string): string {
  const parts = path.split("/").filter(Boolean);
  return parts.length > 2 ? (parts[parts.length - 1] ?? "[path]") : "[path]";
}

/** Hides what should not be pasted in public: invite links, keys, addresses and home folders. */
function redact(raw: string): string {
  return raw
    .replace(inviteLink, "[invite link]")
    .replace(hexKey, "[key]")
    .replace(base64Key, "[key]")
    .replace(ipv4, "[address]")
    .replace(ipv6, "[address]")
    .replace(homePath, keepFileName);
}

/** The text a person copies into a bug report: the redacted message and the context needed to find it. */
export function errorReport(input: ErrorReportInput): string {
  const message = redact(input.raw);
  const lines = [`Error: ${message}`];
  if (input.call !== undefined) lines.push(`Call: ${input.call}`);
  if (input.at !== undefined) lines.push(`Time: ${new Date(input.at).toISOString()}`);
  lines.push(`Justus: ${input.version}`, `Phone: ${input.userAgent}`);
  return lines.join("\n");
}
