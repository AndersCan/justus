/** Whether the phone app opened this page: both apps load `/index.html`, and only at a start. */
export function isAppStart(pathname: string): boolean {
  return pathname.endsWith("/index.html");
}
