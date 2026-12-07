/** Alt+E, once per press: a held key does not count, nor does Alt+E without the E key. */
export interface KeyPress {
  code: string;
  altKey: boolean;
  repeat: boolean;
}

export function isToggleKey(press: KeyPress): boolean {
  return press.code === "KeyE" && press.altKey && !press.repeat;
}
