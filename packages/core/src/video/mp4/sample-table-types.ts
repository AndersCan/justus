/** Sample table facts of one track, read from its stbl boxes. Units of duration and gaps are track units. */
export interface SampleTable {
  samples: number;
  duration: number;
  bytes: number;
  /** First ctts offset, signed. 0 without ctts. */
  firstOffset: number;
  /** Last keyframe to the end counts. */
  longestKeyframeGap: number;
  tables: Map<string, Uint8Array>;
}
