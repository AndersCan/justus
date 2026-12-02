const realClock = Date.prototype.toLocaleTimeString;

function setClock(clock: Date["toLocaleTimeString"]): void {
  Object.defineProperty(Date.prototype, "toLocaleTimeString", {
    value: clock,
    configurable: true,
    writable: true,
  });
}

/** Makes every clock time read as a phone set to `locale` would show it. Returns the undo. */
export function fakePhoneClock(locale: string): () => void {
  setClock(function (
    this: Date,
    _phoneLocale?: Intl.LocalesArgument,
    options?: Intl.DateTimeFormatOptions,
  ): string {
    return realClock.call(this, locale, options);
  });
  return () => setClock(realClock);
}
