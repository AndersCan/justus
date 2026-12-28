/** What the code of a computer holds: a secret that works once, the computer's identity and its name. */
export type ComputerCode = { secret: string; computer: string; name: string };

/** A code that shows on this computer until `endsAt` (ms). */
export type ShownComputerCode = ComputerCode & { endsAt: number };

/**
 * How adding a computer goes on this phone. "reaching": the computer has not answered. "tooOld": its code ran out.
 * "used": somebody else used the code first. "full": this person has all the computers they can have.
 * "shutOut": this person shut the computer out, so it has to be started over first. "failed": it could not be saved.
 */
export type AddingState = "reaching" | "added" | "tooOld" | "used" | "full" | "shutOut" | "failed";

export type AddingComputer = ComputerCode & { state: AddingState };

/** One of this person's computers. */
export type OwnComputer = { identity: string; name: string; isOnline: boolean };

export type ComputersSummary = {
  /** This person's computers, on their phone and on each of the computers. */
  computers: readonly OwnComputer[];
  /** On the phone: the computer it adds now, or added last. */
  adding?: AddingComputer;
  /** On a computer: whose it is, and whether they shut it out. */
  owner?: { identity: string; isShutOut: boolean };
  /** On a computer that is nobody's: the code it shows. */
  code?: ShownComputerCode;
};

export const ComputerError = {
  INVALID_CODE: "justus.computers/invalid-code",
  /** This device belongs to somebody, so it cannot add a computer or show a code. */
  IS_OWNED: "justus.computers/is-owned",
  NOT_FOUND: "justus.computers/not-found",
  WRITE_FAILED: "justus.computers/write-failed",
} as const;
