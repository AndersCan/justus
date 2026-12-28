/** Where the devices of one person meet, also when they share no album yet: by the identity of the other device. */
import { isHexKey, isTextJSON } from "../membership/records";

export interface Meeting {
  /** What their topic is made from. */
  secret: string;
  /** On a computer: what its person calls themselves. */
  name?: string;
  /** On a computer: that is a new phone it named. The two meet here also when the phone's yes never arrived. */
  isNewPhone?: true;
}

export type Meetings = Readonly<Record<string, Meeting>>;

export const NO_MEETINGS: Meetings = {};

/** The saved file; undefined when it has another shape. */
export function meetingsFromJson(parsed: unknown): Meetings | undefined {
  if (!isTextJSON(parsed) || parsed.version !== 1 || !isTextJSON(parsed.meetings)) {
    return undefined;
  }
  const saved = Object.entries(parsed.meetings);
  const read = saved.flatMap(([identity, meeting]) => {
    if (!isTextJSON(meeting) || !isHexKey(identity)) return [];
    const { secret, name, isNewPhone } = meeting;
    if (typeof secret !== "string" || !isHexKey(secret)) return [];
    const read: Meeting = {
      secret,
      ...(typeof name === "string" ? { name } : {}),
      ...(isNewPhone === true ? { isNewPhone } : {}),
    };
    return [[identity, read] as const];
  });
  return read.length === saved.length ? Object.fromEntries(read) : undefined;
}

export function meetingsToJson(meetings: Meetings): unknown {
  return { version: 1, meetings };
}
