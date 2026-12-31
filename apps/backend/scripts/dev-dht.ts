/**
 * The `bootstrap=` argument a dev worklet gets. Only with several peers, and
 * only once the local DHT has printed the port it bound.
 */
interface BootstrapOptions {
  peers: number;
  port: number | undefined;
}

export function bootstrapArgs(options: BootstrapOptions): string[] {
  if (options.peers < 2 || options.port === undefined) return [];
  return [`bootstrap=127.0.0.1:${options.port}`];
}
