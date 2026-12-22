/** Whether the app lets people add videos. */
export type VideoSwitch = "on" | "off";

/**
 * Off until every host can add and play videos; turned on together with the
 * peer protocol version that carries them. Callers take the switch as an input
 * with this as its default, so a test can pass "on".
 */
export const VIDEO_SWITCH: VideoSwitch = "off";
