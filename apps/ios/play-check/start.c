void startPlayCheck(void);

/** Runs when the app loads this library, before the app's own code. */
__attribute__((constructor)) static void start(void) { startPlayCheck(); }
