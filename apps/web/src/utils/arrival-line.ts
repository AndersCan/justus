import type { DownloadSpeed } from "@justus/core";
import type { PhotoWait } from "./photo-wait";
import { speedMegabytes } from "./speed-words";

/** What the status row under who is connected shows: the photos-waiting row as today, or the live (or finished) speed beside its lead. */
export type ArrivalLine =
  | { kind: "wait"; wait: PhotoWait }
  | {
      kind: "speed";
      lead: "coming" | "downloading" | "done";
      coming?: number;
      megabytes: string;
      onWifi: boolean;
      /** The one person whose phone sends; unset when several send or nobody knows who. */
      from?: string;
    };

export interface ArrivalLineOptions {
  speed: DownloadSpeed | undefined;
  albumId: string;
  members: readonly { key: string; name: string }[];
}

/** A speed row replaces the "photos wait for" part; it appears only when nothing else would be lost. */
export function arrivalLine(wait: PhotoWait, options: ArrivalLineOptions): ArrivalLine {
  const { speed, albumId, members } = options;
  const today: ArrivalLine = { kind: "wait", wait };
  if (speed === undefined || speed.folderId !== albumId) return today;
  const megabytes = speedMegabytes(speed.bytesPerSecond);
  if (megabytes === undefined) return today;
  let lead: "coming" | "downloading" | "done";
  if (speed.isDone) {
    if (wait.coming !== undefined || wait.waitsFor !== undefined) return today;
    lead = "done";
  } else {
    lead = wait.coming !== undefined ? "coming" : "downloading";
  }
  const [sender, ...others] = speed.from;
  const from =
    others.length === 0 ? members.find((member) => member.key === sender)?.name : undefined;
  return {
    kind: "speed",
    lead,
    ...(lead === "coming" ? { coming: wait.coming } : {}),
    megabytes,
    onWifi: speed.isLocal,
    ...(from === undefined ? {} : { from }),
  };
}
