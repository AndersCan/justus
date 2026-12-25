let isRefusing = () => false;

/** Sets what tells the gateway that Kid mode is on. */
export function refuseChangesWhile(check: () => boolean): void {
  isRefusing = check;
}

/** Whether changes stay in the page now. */
export function isRefusingChanges(): boolean {
  return isRefusing();
}
