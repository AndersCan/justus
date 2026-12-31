export interface SavedAlbum {
  id: string;
  name: string;
  /** Photos and videos in the album. */
  photos: number;
  /** How many of them are whole on this computer. Unset while that is not read. */
  here?: number;
  /**
   * On a person's computer: how many of them it still has to save, or "unread" while it does not know which
   * there are. Unset for an album that is this computer's own.
   */
  left?: number | "unread";
  /** Originals this computer has only a smaller copy of and does not fetch again. Unset for none. */
  notKept?: number | undefined;
  /** The person left or deleted the album, and the computer deletes it then (ms). */
  endsAt?: number;
  /** Nothing more is saved, as the disk is full. */
  isFull: boolean;
}

export interface SavedAlbums {
  albums: SavedAlbum[];
  /** Whether the phone of the person whose computer this is can be reached now. */
  isPersonConnected: boolean;
}
