/* The p2p stack ships no type declarations; ambient `any` surfaces are fine —
 * the store code guards its usage defensively. */

declare module "corestore" {
  const Corestore: any;
  export default Corestore;
}

declare module "hypercore" {
  const Hypercore: any;
  export default Hypercore;
}

declare module "hypercore-crypto" {
  const crypto: any;
  export default crypto;
}

declare module "hyperdrive" {
  const Hyperdrive: any;
  export default Hyperdrive;
}

declare module "hyperswarm" {
  const Hyperswarm: any;
  export default Hyperswarm;
}

declare module "protomux" {
  const Protomux: any;
  export default Protomux;
}

declare module "compact-encoding" {
  const c: any;
  export default c;
}
declare module "hyperdht/testnet" {
  const createTestnet: any;
  export default createTestnet;
}

declare module "hyperdht/testnet.js" {
  interface TestnetNode {
    address(): { host: string; port: number };
  }
  interface Testnet {
    nodes: TestnetNode[];
    destroy(): Promise<void>;
  }
  function createTestnet(size: number, options: { host: string; port: number }): Promise<Testnet>;
  export = createTestnet;
}

declare module "sodium-native" {
  export const crypto_secretbox_NONCEBYTES: number;
  export const crypto_secretbox_MACBYTES: number;
  export const crypto_secretbox_KEYBYTES: number;
  export function crypto_secretbox_easy(
    c: Uint8Array,
    m: Uint8Array,
    n: Uint8Array,
    k: Uint8Array,
  ): void;
  export function crypto_secretbox_open_easy(
    m: Uint8Array,
    c: Uint8Array,
    n: Uint8Array,
    k: Uint8Array,
  ): boolean;
  export function crypto_generichash(out: Uint8Array, input: Uint8Array): void;
}
