import { createLoopbackPush, createWorkletRuntime } from "@ekrooh/bare/runtime";
import {
  checkClearProgress,
  checkDownloadProgress,
  checkDownloadSpeed,
  checkPhotoChanged,
  type ClearProgress,
  type DownloadProgress,
  type DownloadSpeed,
  photoSpecs,
  SHARED_IN_DIR,
  type PhotoChanged,
} from "@justus/core";
import fs from "bare-fs";
import path from "bare-path";
import crypto from "bare-crypto";
import { resolveJustusConfig } from "./config";
import { freeBytesIn } from "./albums/move-space";
import { createPhotoStore, originalsFolder, type PhotoStore } from "./photo-store";
import { createDownloadSpeed } from "./photos/download-speed";
import { createPhotosPlugin } from "./photos-plugin";
import { createLogsPlugin } from "./logs-plugin";
import { createLockPluginStub } from "./lock-plugin";
import { createNetworkPluginStub } from "./keep-all/network-plugin";
import { createSharePluginStub } from "./share-plugin";
import { createSharedInPlugin } from "./shared-in-plugin";
import { createLazyMedia } from "./lazy-media";
import { createMediaPluginStub } from "./media-plugin";
import { createBareFiles } from "./adapters/bare-files";
import { createHyperDriveStore } from "./adapters/hyper-drive-store";
import { createHyperPeerNetwork } from "./adapters/hyper-peer-network";
import { createSlowLink } from "./slow-link/slow-link";
import { createStartOver } from "./start-over/start-over";
import { createBlocksPlugin } from "./blocks-plugin";
import { createBlocksStore } from "./blocks-store";
import { readActivity } from "./activity/read-activity";
import { createPeerLinks } from "./peers/peer-links";
import { createPeersPlugin } from "./peers/peers-plugin";
import { createComputersPlugin } from "./computers-plugin";
import { createNewPhonePlugin } from "./new-phone/new-phone-plugin";
import { isComputerPlatform, nameOfDevice } from "./devices/computer-name";
import { createFriendsPlugin } from "./friends-plugin";
import { createFriendsStore } from "./friends-store";
import { createPictureStore } from "./profile-pictures/picture-store";
import { createDevicePrefsPlugin } from "./device-prefs/plugin";
import { createDevicePrefsStore } from "./device-prefs/store";
import { createSeenPlugin } from "./seen-plugin";
import { createSeenStore } from "./seen-store";
import { createDevInbox } from "./dev-inbox";
import { registerUploadRoute } from "./upload-route";
import { registerOriginalUploadRoute } from "./originals/upload-original";
import { registerVideoUploadRoute } from "./video/video-upload-route";
import { createLogCollector } from "./log-collector";
import type { FsLike, PathLike } from "./log-collector";
import { createHostConvert, type InvokeOnHost } from "./originals/convert-port";
import { createConvertPlugin } from "./originals/convert-plugin";
import { registerLogRoutes } from "./log-routes";
import { collectorSink } from "./log-sink";
import { createP2pLog } from "./p2p-log";
import { logUncaught } from "./uncaught-log";
import { sendHandoff, watchParentDeath } from "./desktop";
import { appVersion } from "./app-version";
import { openCommandSocket } from "./command-line/command-socket";
import { createCommands } from "./command-line/commands";
import { checkCode } from "./membership/check-code";

declare const Bare: {
  readonly platform: string;
  exit(code?: number): void;
  on(event: "suspend" | "resume", handler: () => void): void;
  on(event: "uncaughtException" | "unhandledRejection", handler: (thrown: unknown) => void): void;
  off(event: "uncaughtException" | "unhandledRejection", handler: (thrown: unknown) => void): void;
  /** Stops the event loop until `resume`. Does nothing when the app is back already. */
  idle(): void;
};

const config = resolveJustusConfig();

const storageDir = config.storage ?? ".justus-storage";
const cacheDir = config.cache ?? ".justus-cache";

const bareFiles = createBareFiles();
const startOver = createStartOver({
  storageDir,
  // On a computer the cache is in `storageDir`, and goes with it.
  ...(isComputerPlatform(Bare.platform) ? {} : { cacheDir }),
  files: bareFiles.fs,
  paths: bareFiles.path,
});
// Before anything in the folder is open. On a phone only one that was replaced or refused can ask for
// it, and that is taken back once it is the person's phone again (new-phone/new-phone-code.ts).
startOver.finish();

// Debug-log collector: capture the backend's own console output from the very
// first line of startup into a bounded ring buffer + rotating JSONL, served
// over /__logs (issue #13). Installed before the runtime/store are built so
// their construction logs are captured too.
const logCollector = createLogCollector({
  dir: cacheDir,
  // The production runtime injects the real bare fs/path (the module avoids a
  // top-level bare import so it loads under Node/vitest — see log-collector).
  fs: fs as unknown as FsLike,
  path: path as unknown as PathLike,
});
logCollector.start();
const p2pSink = collectorSink(logCollector);
logUncaught(Bare, (message) => {
  logCollector.append({ level: "error", source: "backend", message });
});

const runtime = createWorkletRuntime({
  webAssets: config.webAssets,
  storage: config.storage,
  cache: config.cache,
  deviceMode: config.deviceMode,
  auth: config.auth,
  host: config.host,
  port: config.port,
  allowedOrigins: config.allowedOrigins,
  handoffFile: config.handoffFile,
});

// Backend → web push seam (`createLoopbackPush`, shipped in @ekrooh/bare
// 0.2.0): writes DISPATCH envelopes to the connected protocol socket.
const push = createLoopbackPush(runtime.server, runtime.protocol);

/** Who waits in a terminal for a phone to add this computer. */
const computersListeners = new Set<() => void>();

function pushChange(change: PhotoChanged) {
  if (change.cause === "computers") for (const listener of [...computersListeners]) listener();
  // Dev only (same cost reasoning as `checkContract` in photos-plugin.ts).
  if (config.dev) {
    const violation = checkPhotoChanged(change);
    if (violation) console.error(violation);
  }
  push(
    {
      type: "DISPATCH",
      pluginId: photoSpecs.changed.pluginId,
      event: photoSpecs.changed.name,
      args: change,
    },
    null,
  );
}

function pushSpeed(speed: DownloadSpeed) {
  // Dev only, as for `pushChange`.
  if (config.dev) {
    const violation = checkDownloadSpeed(speed);
    if (violation) console.error(violation);
  }
  push(
    {
      type: "DISPATCH",
      pluginId: photoSpecs.speed.pluginId,
      event: photoSpecs.speed.name,
      args: speed,
    },
    null,
  );
}

function pushProgress(progress: DownloadProgress) {
  // Dev only, as for `pushChange`.
  if (config.dev) {
    const violation = checkDownloadProgress(progress);
    if (violation) console.error(violation);
  }
  push(
    {
      type: "DISPATCH",
      pluginId: photoSpecs.progress.pluginId,
      event: photoSpecs.progress.name,
      args: progress,
    },
    null,
  );
}

function pushClearing(progress: ClearProgress) {
  // Dev only, as for `pushChange`.
  if (config.dev) {
    const violation = checkClearProgress(progress);
    if (violation) console.error(violation);
  }
  push(
    {
      type: "DISPATCH",
      pluginId: photoSpecs.clearing.pluginId,
      event: photoSpecs.clearing.name,
      args: progress,
    },
    null,
  );
}

const drives = createHyperDriveStore(path.join(storageDir, "corestore"), undefined, {
  freeBytes: () => freeBytesIn(fs, storageDir),
});

const network = createHyperPeerNetwork({
  log: createP2pLog(p2pSink),
  bootstrap: config.bootstrap,
  recordAddresses: config.dev,
  replicate: (conn, mayOffer) => drives.replicate(conn, mayOffer),
  identity: drives,
  pace: config.slowLinkKbps ? createSlowLink({ kbitPerSecond: config.slowLinkKbps }) : undefined,
});

// The iPhone app leaves (`suspend`) and returns (`resume`). iOS takes the sockets in between;
// the runtime opens its own server again.
// It ends an app that is not idle within 30 s of being left, so the goodbye gets 5.
const GOODBYE_MS = 5_000;
Bare.on("suspend", () => {
  const limit = new Promise<void>((resolve) => setTimeout(resolve, GOODBYE_MS));
  void Promise.race([network.pause(), limit]).then(() => Bare.idle());
});
Bare.on("resume", () => void network.resume());

const friendsStore = createFriendsStore({
  dir: storageDir,
  files: bareFiles.fs,
  paths: bareFiles.path,
});

// Profile pictures, one file each in `storageDir`. Sharing is off without it.
const pictureStore = createPictureStore({
  dir: bareFiles.path.join(storageDir, "profile-pictures"),
  files: bareFiles.fs,
  paths: bareFiles.path,
});

const callHost: InvokeOnHost = async ({ pluginId, name, timeoutMs }, args) => {
  const reply = await runtime.hostBridge?.invokeOnHost(
    {
      type: "INVOKE_REQUEST",
      pluginId,
      event: name,
      requestId: crypto.randomBytes(8).toString("hex"),
      args,
    },
    new Uint8Array(0),
    timeoutMs,
  );
  return reply ?? undefined;
};

const store: PhotoStore = createPhotoStore({
  log: p2pSink,
  pictureStore,
  isFriend: (identity) => {
    const [e, friends] = friendsStore.list();
    return !e && friends.some((f) => f.identity === identity);
  },
  friends() {
    const [error, friends] = friendsStore.list();
    return error ? [] : friends;
  },
  friendsDamage: friendsStore.damage,
  async addFriend({ identity, name }) {
    const [error] = await friendsStore.add(identity, name);
    return !error;
  },
  isBlocked: (identity) => blocksStore.has(identity),
  blocksDamage: () => blocksStore.damage(),
  storageDir,
  cacheDir,
  // The dev inbox (and any picker-configured local import root) writes files
  // OUTSIDE `cacheDir`, so it must be an allowed import root or `addFromPath`
  // rejects it as FORBIDDEN (issue #157, introduced by the #118 root
  // containment). The upload route stages under `cacheDir/uploads`, which is
  // already covered by the default `[cacheDir]` root.
  // Android puts shrunk videos next to `storageDir`, in app storage: the system may empty the cache.
  importRoots: [
    cacheDir,
    path.join(path.dirname(storageDir), "video-staging"),
    ...(config.inbox ? [config.inbox] : []),
  ],
  server: runtime.server,
  computerName: nameOfDevice(Bare.platform, { isPhone: config.isPhone === true }),
  downloadsDir: config.downloadsDir,
  isComputer: isComputerPlatform(Bare.platform) && config.isPhone !== true,
  deviceName: `Device-${Math.floor(Math.random() * 100000)}`,
  onChanged: pushChange,
  onClearing: pushClearing,
  onProgress: pushProgress,
  seedOnEmpty: config.dev && config.seedSamples !== false,
  fs,
  path,
  crypto,
  drives,
  network,
  peerProtocol: config.peerProtocol,
  // Only the phones can convert; the desktop app has a channel nobody would answer on.
  convert: config.deviceMode === false ? undefined : createHostConvert(callHost),
  isUnmetered: config.unmetered,
});

// Reports how fast each album's photos arrive, from the bytes the drive store reads.
const downloadSpeed = createDownloadSpeed({
  albumOf: store.albumOfDrive,
  onSpeed: pushSpeed,
  now: Date.now,
  schedule: (task, ms) => {
    const timer = setTimeout(task, ms);
    return () => clearTimeout(timer);
  },
});
drives.onFileBytes(downloadSpeed.add);
drives.onBlockSent(store.blockSent);

/** What this computer did for its person. */
function activity() {
  return readActivity({
    store,
    friends() {
      const [error, friends] = friendsStore.list();
      return error ? [] : friends;
    },
    freeBytes: () => freeBytesIn(fs, storageDir),
    now: Date.now,
  });
}

// Follows the network from the start, so the Peers page can say what went wrong before it was opened.
const peerLinks = createPeerLinks({
  watch: network,
  // While the store starts it knows of nobody, which would read as no peers at all.
  contacts: () => store.ready().then(() => store.contacts()),
  lookFor: (topic) => {
    if (store.mayUseNetwork()) network.lookOnce(topic);
  },
  now: Date.now,
});

runtime.pluginRegistry.register(createPhotosPlugin({ store, checkContract: config.dev }));
runtime.pluginRegistry.register(createPeersPlugin({ links: peerLinks }));
runtime.pluginRegistry.register(createLogsPlugin({ collector: logCollector }));
runtime.pluginRegistry.register(createMediaPluginStub());
runtime.pluginRegistry.register(createLockPluginStub());
runtime.pluginRegistry.register(createNetworkPluginStub());
runtime.pluginRegistry.register(createSharePluginStub());
runtime.pluginRegistry.register(createConvertPlugin());
// Photos other apps shared to Justus wait in `<cacheDir>/shared-in` until an album takes them.
runtime.pluginRegistry.register(
  createSharedInPlugin({
    dir: path.join(cacheDir, SHARED_IN_DIR),
    files: bareFiles.fs,
    paths: bareFiles.path,
    media: createLazyMedia(runtime.server, bareFiles.fs),
  }),
);

// Per-device friends: names this device gave to people, keyed by identity key.
// Local only, so a file in `storageDir` (not localStorage: the web origin's
// port can change, the desktop host falls back to a random one when its fixed
// port is taken).
runtime.pluginRegistry.register(
  createFriendsPlugin({
    store: friendsStore,
    ownIdentity: () => store.identity(),
    crypto,
    onChanged: (change) => store.friendsChanged(change),
    links: () => store.friendLinks(),
    ownComputerIdentities: () => store.ownComputerIdentities(),
  }),
);

// This person's own computers, and the code that adds one.
runtime.pluginRegistry.register(
  createComputersPlugin({
    computers: () => store.computers(),
    activity,
    deletedPhotos: () => store.deletedPhotos(),
    saveDeleted: (ids) => store.saveDeleted(ids),
  }),
);

// A new phone gets the albums of a lost one back from a computer.
runtime.pluginRegistry.register(createNewPhonePlugin({ codes: () => store.newPhoneCodes() }));

// Per-device blocks: the people this phone has blocked, keyed by identity key.
// Local only, in `storageDir` for the same reason as the friends file.
const blocksStore = createBlocksStore({
  dir: storageDir,
  files: bareFiles.fs,
  paths: bareFiles.path,
});
runtime.pluginRegistry.register(
  createBlocksPlugin({
    store: blocksStore,
    ownIdentity: () => store.identity(),
    onChanged: () => store.blocksChanged(),
    onUnblock: (options) => store.blockEnding(options),
    otherPhonesOf: (identity) => store.otherPhonesOf(identity),
  }),
);

// Per-device seen file: which album was used last and which photos this phone
// knows. Local only, in `storageDir` for the same reason as the friends file.
runtime.pluginRegistry.register(
  createSeenPlugin({
    store: createSeenStore({ dir: storageDir, files: bareFiles.fs, paths: bareFiles.path }),
  }),
);

// Per-device choices: terms agreed, theme, sort and the like. In `storageDir`
// because the phones get a new port, so an empty localStorage, on every launch.
runtime.pluginRegistry.register(
  createDevicePrefsPlugin({
    store: createDevicePrefsStore({ dir: storageDir, files: bareFiles.fs, paths: bareFiles.path }),
  }),
);

// The real upload route on the worklet's own loopback server — the add path
// the browser "Pick photo" uses in dev and on the device WebView alike.
registerUploadRoute({
  server: runtime.server,
  store,
  uploadsDir: path.join(cacheDir, "uploads"),
  ...createBareFiles(),
});
registerVideoUploadRoute({
  server: runtime.server,
  store,
  uploadsDir: path.join(cacheDir, "uploads"),
  newId: () => crypto.randomBytes(8).toString("hex"),
  ...createBareFiles(),
});
registerOriginalUploadRoute({
  server: runtime.server,
  stagingFolder: originalsFolder(path, cacheDir),
  freeBytes: () => freeBytesIn(bareFiles.fs, storageDir) ?? Infinity,
  newId: () => crypto.randomBytes(8).toString("hex"),
  log: createP2pLog(),
  ...createBareFiles(),
});

// Debug-log surface: pull backend lifecycle logs and ingest external batches.
registerLogRoutes({
  server: runtime.server,
  collector: logCollector,
  debugState: () => store.debugState(),
  keyringFiles: () => store.keyringFiles(),
});

if (config.dev && config.inbox) {
  createDevInbox({
    inboxDir: config.inbox,
    ...createBareFiles(),
    onFile: (filePath) => {
      void (async () => {
        const [err] = await store.add(filePath);
        if (err) console.error(`[justus] inbox import failed: ${err.message}`);
      })();
    },
  });
}

let isClosing = false;

/** Graceful close, bounded so a stuck socket cannot keep a dead app alive. */
function shutdown(code: number): void {
  isClosing = true;
  const timer = setTimeout(() => Bare.exit(code), 2_000);
  runtime.close(() => {
    clearTimeout(timer);
    Bare.exit(code);
  });
}

/** Told to the `justus start` that runs this backend: a window opens, so start again when that is closed. Pinned in apps/desktop/src/command.zig. */
const GAVE_WAY = 75;

/** Resolves once the host has the handoff. One that ends before looks as if it could not start. */
let handedOff: () => void = () => {};
const isHandedOff = new Promise<void>((resolve) => {
  handedOff = resolve;
});

if (config.handoffFd !== undefined) {
  void watchParentDeath(() => shutdown(0));
  void openCommandSocket({
    // Next to the lock that keeps a second Justus out of this folder.
    paths: [
      path.join(storageDir, "command.sock"),
      ...(config.otherSocket === undefined ? [] : [config.otherSocket]),
    ],
    files: bareFiles.fs,
    log: createP2pLog(p2pSink),
    run: createCommands({
      version: appVersion,
      hasWindow: config.hasWindow !== false,
      folder: storageDir,
      computers: store.computers,
      ownIdentity: () => store.identity(),
      idOf: (identity) => checkCode(identity, crypto),
      savedAlbums: store.savedAlbums,
      activity,
      freeBytes: () => freeBytesIn(fs, storageDir),
      onComputersChanged(listener) {
        computersListeners.add(listener);
        return () => computersListeners.delete(listener);
      },
      isClosing: () => isClosing,
      giveWay: () => void isHandedOff.then(() => shutdown(GAVE_WAY)),
    }),
  });
}

/** Deletes what starting over put away. What stays is tried again at the next start. */
function clearStartedOver(): void {
  try {
    startOver.clearLeft();
  } catch (error: unknown) {
    console.error(`[justus] what was put away is not deleted yet: ${String(error)}`);
  }
}

void store
  .ready()
  .then(() => runtime.start())
  .then(async (credentials) => {
    console.log(`[justus] worklet ready at ${credentials.origin}`);
    if (config.handoffFd !== undefined) {
      await sendHandoff(config.handoffFd, credentials, (err) => {
        console.error(`[desktop] handoff to the host failed: ${err.message}`);
        shutdown(1);
      });
      handedOff();
    }
    // Now, as the host gives a start only so long.
    clearStartedOver();
    return store.status();
  })
  .then((status) => {
    console.log(
      `[justus] role=${status.folder.role} name=${status.name} photos=${status.photos} peers=${status.peers}`,
    );
  })
  .catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[justus] startup failed: ${message}`);
    if (config.handoffFd !== undefined) shutdown(1);
  });
