/**
 * The `bootstrap=` argument a dev worklet gets. A single peer needs none. Several
 * peers need the port the local DHT bound; without it they must not start, so
 * this throws rather than returning no bootstrap.
 */
interface BootstrapOptions {
  peers: number;
  port: number | undefined;
}

/** `[error, undefined]` or `[undefined, args]`: the shape of the backend's `EitherResult`. */
export type BootstrapResult = [Error, undefined] | [undefined, string[]];

export function bootstrapArgs(options: BootstrapOptions): BootstrapResult {
  if (options.peers < 2) return [undefined, []];
  if (options.port === undefined) {
    return [
      new Error("the local DHT exited before it bound a port, so the dev peers cannot bootstrap"),
      undefined,
    ];
  }
  return [undefined, [`bootstrap=127.0.0.1:${options.port}`]];
}
