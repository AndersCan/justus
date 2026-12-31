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

/**
 * How far a computer is with this person's albums, as it said last. `albumsLeft`: it said nothing about those yet.
 * `notKept`: originals it has only a smaller copy of and does not fetch again, as somebody cleared them there. Unset for none.
 */
export type ComputerProgress = { photosLeft: number; albumsLeft: number; notKept?: number };

/** What a computer said last about one album of this person. */
export type ComputerAlbumCount = {
  /** The album's id on this phone. */
  id: string;
  /** How many of its photos the computer lacks. Unset while it said nothing about the album yet. */
  photosLeft?: number;
  /** As in `ComputerProgress`, of this album. Unset for none. */
  notKept?: number;
  /** The count is with every photo that this phone added before (ms, its own clock). Unset when that is not known, as after a start. */
  coversUntil?: number;
  /** While `coversUntil` is unset: when this phone added its first photo since its start. The count can be without that one. */
  uncountedFrom?: number;
  /** The computer is connected, and had the time to count what it did not know when it connected. */
  isNow?: true;
};

/** One of this person's computers. `saves` and `albums` are set on the phone only. */
export type OwnComputer = {
  identity: string;
  name: string;
  isOnline: boolean;
  saves?: ComputerProgress;
  /** Each album the phone gives it. */
  albums?: readonly ComputerAlbumCount[];
};

export type ComputersSummary = {
  /** Whether this device can show a code. A phone never is somebody's computer. */
  isComputer: boolean;
  /** This person's computers, on their phone and on each of the computers. */
  computers: readonly OwnComputer[];
  /** On the phone: the computer it adds now, or added last. */
  adding?: AddingComputer;
  /**
   * On a computer: whose it is, what they call themselves ("" unknown), and whether they shut it out.
   * `willStartOver`: somebody at the computer asked for that, and the next start does it.
   */
  owner?: { identity: string; name: string; isShutOut: boolean; willStartOver?: true };
  /** On somebody's computer: how many photos it keeps that were deleted. Unset for none. */
  deletedPhotos?: number;
  /** On a computer that is nobody's: the code it shows. */
  code?: ShownComputerCode;
};

/** On a person's computer: a photo or video that they added, and that was deleted less than 30 days ago. */
export type DeletedPhotoKept = {
  id: string;
  /** What its file is called when it is saved. */
  name?: string;
  album: string;
  isVideo: boolean;
  /** A picture of it. Unset for a video without one. */
  thumbUrl?: string;
  /** When it goes from this computer (ms). */
  endsAt: number;
};

/** How many files were copied to the Downloads folder, and how many could not be. */
export type SavedPhotos = { saved: number; failed: number };

export const ComputerError = {
  INVALID_CODE: "justus.computers/invalid-code",
  /** This device belongs to somebody, so it cannot add a computer or show a code. */
  IS_OWNED: "justus.computers/is-owned",
  /** This device is nobody's, so there is nothing to start over. */
  NOT_OWNED: "justus.computers/not-owned",
  NOT_FOUND: "justus.computers/not-found",
  WRITE_FAILED: "justus.computers/write-failed",
} as const;
