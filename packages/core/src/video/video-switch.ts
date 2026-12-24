/** Whether the app lets people add videos. */
export type VideoSwitch = "on" | "off";

/**
 * On since peer protocol 7, which carries videos. Callers take the switch as an
 * input with this as its default, so a test can pass "off".
 */
export const VIDEO_SWITCH: VideoSwitch = "on";
