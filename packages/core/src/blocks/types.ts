export type Blocked = {
  identity: string;
  name: string;
  at: number;
  /** The same person's other phones, which the block covers too. Absent when this phone knows of none. */
  otherPhones?: string[];
};

export const BLOCK_NAME_MAX = 40;

export const BlockError = {
  INVALID_KEY: "justus.blocks/invalid-key",
  NAME_REQUIRED: "justus.blocks/name-required",
  SELF: "justus.blocks/self",
  WRITE_FAILED: "justus.blocks/write-failed",
} as const;
