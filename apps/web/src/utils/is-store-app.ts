/** The iPhone and Android apps set this on the page. */
export function isStoreApp(): boolean {
  return (window as { BareShell?: boolean }).BareShell === true;
}
