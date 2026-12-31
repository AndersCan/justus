import {
  resolveCliConfig,
  resolveWorkletConfig,
  type WorkletRuntimeOptions,
} from "@ekrooh/bare/runtime";
import { parseHandoffFd } from "./desktop";
import { parseSlowLink } from "./slow-link/parse-slow-link";

/** Global provided by the Bare runtime (also present in bare-kit worklets). */
declare const Bare: { argv?: string[] } | undefined;

export type JustusRuntimeOptions = WorkletRuntimeOptions & {
  /** Dev mode (`mode=dev`): auth off, fixed port, seeded photos, inbox watcher. */
  dev: boolean;
  /** Dev mode starts a "Sample photos" album on an empty store; `seed=off` leaves it empty. */
  seedSamples?: boolean;
  /** Dev-only: watched folder; a file dropped here is imported as a photo. */
  inbox?: string;
  /** Hyperswarm DHT bootstrap servers (dev/test: point at a local DHT). The desktop app never passes it. */
  bootstrap?: string[];
  /** Dev only (`protocol=<n>`): the peer protocol this device announces, to play an older or newer phone. */
  peerProtocol?: number;
  /** Dev only (`slowlink=<kbit/s>`): the bytes this device exchanges with peers are paced to that rate. */
  slowLinkKbps?: number;
  /** Dev only (`device=phone`): this device plays a phone, whatever it runs on. */
  isPhone?: boolean;
  /** `downloads=`: the person's Downloads folder. Only a computer passes it. */
  downloadsDir?: string;
  /** `socket=`: where to listen for commands when the storage folder cannot hold a socket. */
  otherSocket?: string;
  /** `window=off`: Justus was started from a terminal, without a window. */
  hasWindow?: boolean;
  /** Desktop host: fd to hand the origin + bootstrap nonce to (not dev). */
  handoffFd?: number;
  /**
   * `network=unmetered` (a computer with no mobile data): the backend starts
   * as "not on mobile data" instead of waiting to be told. A page or host report still wins.
   */
  unmetered: boolean;
};

/**
 * Resolves the worklet configuration. On device, the host passes
 * `["<webAssets>", "<storage>", "<cache>"]` as `start(...)` args and the
 * framework's `resolveWorkletConfig()` parses them (auth on, ephemeral port).
 * Under the bare CLI, labeled tokens are parsed by the framework too; dev
 * mode (auth off, port 8080) is chosen only by the explicit `mode=dev` token,
 * plus `origin=` for the Vite dev page. `inbox=` and `bootstrap=` are ours.
 */
export function resolveJustusConfig(): JustusRuntimeOptions {
  const argv = typeof Bare !== "undefined" && Array.isArray(Bare.argv) ? Bare.argv : [];
  function label(name: string): string | undefined {
    const found = argv.find((argument) => argument.startsWith(`${name}=`));
    return found?.slice(name.length + 1);
  }
  const unmetered = argv.includes("network=unmetered");
  const downloadsDir = label("downloads") || undefined;
  const bootstrapArg = label("bootstrap");
  const bootstrap = bootstrapArg ? [bootstrapArg] : undefined;
  // The desktop host launches us with `handoff=<fd>` plus labeled tokens
  // (`auth=on port=<n> storage=...`): production semantics, credentials over the
  // pipe instead of `handoff.json`.
  const handoffFd = parseHandoffFd(argv);
  if (handoffFd !== undefined) {
    const cli = resolveCliConfig(argv);
    const hasWindow = label("window") !== "off";
    const otherSocket = label("socket") || undefined;
    const host = { handoffFd, hasWindow, downloadsDir, otherSocket, bootstrap };
    return { ...cli, ...host, handoffFile: false, dev: false, unmetered };
  }
  const config = resolveWorkletConfig();
  /**
   * Any start that is not `mode=dev` (the run.sh labeled form, a phone's positional
   * args) is production: the token is read the same way, and phones never pass it.
   */
  if (config.deviceMode !== false) return { ...config, dev: false, unmetered };
  const protocolArg = label("protocol");
  const protocol = Number(protocolArg);
  const peerProtocol = Number.isInteger(protocol) && protocol >= 1 ? protocol : undefined;
  if (protocolArg !== undefined && peerProtocol === undefined) {
    console.error(`protocol=${protocolArg} ignored: not a whole number >= 1`);
  }
  const slowLinkArg = label("slowlink");
  const slowLinkKbps = parseSlowLink(slowLinkArg);
  if (slowLinkArg !== undefined && slowLinkKbps === undefined) {
    console.error(`slowlink=${slowLinkArg} ignored: not a whole number >= 1`);
  }
  return {
    ...config,
    inbox: label("inbox"),
    slowLinkKbps,
    seedSamples: label("seed") !== "off",
    bootstrap,
    peerProtocol,
    isPhone: label("device") === "phone",
    dev: true,
    unmetered,
    downloadsDir,
  };
}
