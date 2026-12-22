/** Sample table facts of one track, read from its stbl boxes. Units of duration and gaps are track units. */
export interface SampleTable {
  samples: number;
  duration: number;
  bytes: number;
  /** When the earliest picture shows. Can be negative; 0 without ctts. */
  firstOffset: number;
  /** From the earliest picture shown to the end of the last one. */
  shownDuration: number;
  /** Last keyframe to the end counts. */
  longestKeyframeGap: number;
  tables: Map<string, Uint8Array>;
}
