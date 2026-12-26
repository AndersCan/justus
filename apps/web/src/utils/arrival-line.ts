import type { DownloadSpeed } from "@justus/core";
import type { PhotoWait } from "./photo-wait";
import { speedMegabytes } from "./speed-words";

/** How many photos and videos of an album this phone has in full, of those it is to have. */
export type Saved = { here: number; total: number };

/** What the speed row starts with: how far along it is, as well as that is known. */
export type SpeedLead =
  | { kind: "saved"; saved: Saved }
  | { kind: "allSaved" }
  | { kind: "coming"; count: number }
  | { kind: "downloading" }
  | { kind: "downloaded" };

/** What the status row under who is connected shows: the photos-waiting row as today, or the live (or finished) speed beside its lead. */
export type ArrivalLine =
  | { kind: "wait"; wait: PhotoWait }
  | {
      kind: "speed";
      lead: SpeedLead;
      megabytes: string;
      onWifi: boolean;
      /** The one person whose phone sends; unset when several send or nobody knows who. */
      from?: string;
    };

export interface ArrivalLineOptions {
  speed: DownloadSpeed | undefined;
  albumId: string;
  /** Set when this phone downloads all of the album. */
  saved?: Saved;
  members: readonly { key: string; name: string }[];
}

interface SpeedLeadOptions {
  isDone: boolean;
  saved: Saved | undefined;
}

function speedLead(wait: PhotoWait, options: SpeedLeadOptions): SpeedLead {
  const { isDone, saved } = options;
  if (saved) return saved.here < saved.total ? { kind: "saved", saved } : { kind: "allSaved" };
  if (wait.coming !== undefined) return { kind: "coming", count: wait.coming };
  return { kind: isDone ? "downloaded" : "downloading" };
}

/** While photos arrive the speed takes the place of the "photos wait for" part, which is back when they have. A finished speed shows only when it hides nothing. */
export function arrivalLine(wait: PhotoWait, options: ArrivalLineOptions): ArrivalLine {
  const { speed, albumId, members, saved } = options;
  const today: ArrivalLine = { kind: "wait", wait };
  if (speed === undefined || speed.folderId !== albumId) return today;
  const megabytes = speedMegabytes(speed.bytesPerSecond);
  if (megabytes === undefined) return today;
  const hasNews = wait.coming !== undefined || wait.waitsFor !== undefined;
  if (speed.isDone && hasNews) return today;
  const [sender, ...others] = speed.from;
  const from =
    others.length === 0 ? members.find((member) => member.key === sender)?.name : undefined;
  return {
    kind: "speed",
    lead: speedLead(wait, { isDone: speed.isDone, saved }),
    megabytes,
    onWifi: speed.isLocal,
    ...(from === undefined ? {} : { from }),
  };
}
