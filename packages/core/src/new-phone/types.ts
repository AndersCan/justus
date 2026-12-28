import type { ComputerCode, ShownComputerCode } from "../computers/types";

/**
 * How a new phone gets the albums back. "reaching": the computer has not answered. "came": they are here.
 * "tooOld": the code ran out. "used": another phone used it first, or the computer belongs to nobody.
 * "notNew": this phone got an album meanwhile. "failed": it could not be saved.
 */
export type BringingState = "reaching" | "came" | "tooOld" | "used" | "notNew" | "failed";

/** `person`: whose albums came back, once they did. */
export type BringingBack = ComputerCode & { state: BringingState; person?: string };

/** "waiting": the old phone can still say no, and `endsAt` (ms) is when silence is a yes. "followed": the new phone took its place. "refused": the old phone said no. */
export type NewPhoneState = "waiting" | "followed" | "refused";

/** A new phone that wants to take this phone's place, or did (`isFollowed`): this phone can still say no. */
export type NewPhoneQuestion = {
  /** Its identity. */
  phone: string;
  /** The name of the computer that named it; "" when it is not known. */
  computer: string;
  isFollowed: boolean;
  /** When silence lets it in (ms). Unset when it is in, and while another computer names another phone. */
  endsAt?: number;
};

export type NewPhoneSummary = {
  /** On the old phone: those it has not answered. */
  questions: readonly NewPhoneQuestion[];
  /** On the old phone: another one took its place, so it gets nothing more. */
  isMoved?: true;
  /** On the new phone: the computer it came back by, and how far that is. */
  cameBack?: { computer: string; state: NewPhoneState; endsAt?: number };
  /** On the new phone: how bringing the albums back goes, or went last. */
  bringing?: BringingBack;
  /** On the computer: the code it shows for a new phone. */
  code?: ShownComputerCode;
  /** On the computer: the phone it named last. */
  named?: { state: NewPhoneState; isOnline: boolean; endsAt?: number };
  /** On a phone that was replaced or refused: somebody asked to start it over, and the next start does it. */
  willStartOver?: true;
};

export const NewPhoneError = {
  INVALID_CODE: "justus.newPhone/invalid-code",
  /** This device is nobody's computer, so it has no albums to bring back. */
  NOT_OWNED: "justus.newPhone/not-owned",
  /** This phone is in an album, or has a computer: it is not new. */
  NOT_NEW: "justus.newPhone/not-new",
  NOT_FOUND: "justus.newPhone/not-found",
  /** This phone was neither replaced nor refused, so it cannot start over. */
  NOT_REPLACED: "justus.newPhone/not-replaced",
  WRITE_FAILED: "justus.newPhone/write-failed",
} as const;
