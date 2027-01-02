/** What the code of a computer holds: a secret that works once, the computer's identity and its name. */
export type ComputerCode = { secret: string; computer: string; name: string };

/** A code that shows on this computer until `endsAt` (ms). `isFound`: a phone came with it a moment ago, and has not added this computer yet. */
export type ShownComputerCode = ComputerCode & { endsAt: number; isFound?: true };

/**
 * How adding a computer goes on this phone. "reaching": the computer has not answered. "tooOld": its code ran out.
 * "used": somebody else used the code first. "full": this person has all the computers they can have.
 * "shutOut": this person shut the computer out, so it has to be started over first. "failed": it could not be saved.
 */
export type AddingState = "reaching" | "added" | "tooOld" | "used" | "full" | "shutOut" | "failed";

/** `isFound`: while "reaching", this phone is connected to the computer. */
export type AddingComputer = ComputerCode & { state: AddingState; isFound?: true };

/**
 * How far a computer is with this person's albums, as it said last. `albumsLeft`: it said nothing about those yet.
 * `notKept`: originals it has only a smaller copy of and does not fetch again, as somebody cleared them there. Unset for none.
 * `albumsOff`: albums somebody chose not to save there. Nothing of them is in the other numbers. Unset for none.
 */
export type ComputerProgress = {
  photosLeft: number;
  albumsLeft: number;
  notKept?: number;
  albumsOff?: number;
};

/** What a computer said last about one album of this person. */
export type ComputerAlbumCount = {
  /** The album's id on this phone. */
  id: string;
  /** How many of its photos the computer lacks. Unset while it said nothing about the album yet. */
  photosLeft?: number;
  /** As in `ComputerProgress`, of this album. Unset for none. */
  notKept?: number;
  /** Somebody chose not to save this album there. It can have some of its photos from before. */
  isOff?: true;
  /**
   * The count is with each photo of this phone whose `driveVersion` is not higher. 0 when it was made from a drive the
   * phone no longer adds to. Unset when the computer did not say, as v2.0.0 does.
   */
  readTo?: number;
  /** It said its last count since this phone started, and could not say `readTo`: its version of Justus is too old. */
  isOld?: true;
  /** The computer is connected, and said so on this connection. */
  isNow?: true;
};

/** One of this person's computers. `saves` and `albums` are set on the phone only. */
export type OwnComputer = {
  identity: string;
  name: string;
  /** It is a phone that somebody added as they add a computer. Unset for a computer, and while an older version of Justus did not say. */
  isPhone?: true;
  isOnline: boolean;
  saves?: ComputerProgress;
  /** Each album the phone gives it. */
  albums?: readonly ComputerAlbumCount[];
  /** What this device sent it over the connections open now; it starts over when a connection does. Unset while there is none. */
  sentBytes?: number;
};

/** How far a computer is with the albums of its person, as it counts itself. `photos` and `photosLeft` are of the albums it read. */
export type ComputerSaving = {
  /** Those the phone gave it. */
  albums: number;
  /** Albums whose photos it does not know yet. */
  albumsLeft: number;
  /** Photos and videos it keeps or is to keep. */
  photos: number;
  photosLeft: number;
  /** As in `ComputerProgress`. */
  notKept?: number;
  /** As in `ComputerProgress`. */
  albumsOff?: number;
  /** Nothing more is saved, as the disk is full. */
  isFull?: true;
  /** Nothing more is saved until this phone is on WiFi: every album that lacks photos waits for it. */
  isWaitingForWifi?: true;
  /** The phone of its person is connected. */
  isPhoneConnected: boolean;
};

export type ComputersSummary = {
  /** Whether Justus runs on a computer here, and not on a phone. */
  isComputer: boolean;
  /**
   * This device can show a code, so that a phone adds it: it is nobody's and has added none itself. A phone also has
   * nothing on it yet: no album, no ask for one, no friend.
   */
  canShowCode?: true;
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
  /** On somebody's computer, while they have not removed it. Unset until their phone said which albums there are. */
  saving?: ComputerSaving;
  /** On a device that is nobody's: the code it shows. */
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
