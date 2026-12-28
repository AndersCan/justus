/** The topics on which the devices of one person meet, also when they share no album yet: by the identity of the other device. */
import { isHexKey, isTextJSON } from "../membership/records";

export type Meetings = Readonly<Record<string, string>>;

export const NO_MEETINGS: Meetings = {};

/** The saved file; undefined when it has another shape. */
export function meetingsFromJson(parsed: unknown): Meetings | undefined {
  if (!isTextJSON(parsed) || parsed.version !== 1 || !isTextJSON(parsed.meetings)) {
    return undefined;
  }
  const saved = Object.entries(parsed.meetings);
  const read = saved.flatMap(([identity, meeting]) => {
    const isRead = typeof meeting === "string" && isHexKey(meeting) && isHexKey(identity);
    return isRead ? [[identity, meeting] as const] : [];
  });
  return read.length === saved.length ? Object.fromEntries(read) : undefined;
}

export function meetingsToJson(meetings: Meetings): unknown {
  return { version: 1, meetings };
}
