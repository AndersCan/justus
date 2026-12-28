<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/brand/justus-wordmark-dark.svg">
  <img alt="Justus" src="assets/brand/justus-wordmark.svg" height="80">
</picture>

[![CI](https://github.com/AndersCan/justus/actions/workflows/ci.yml/badge.svg)](https://github.com/AndersCan/justus/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/docs-github%20pages-blue)](https://anderscan.github.io/justus/)

Private photo sharing, directly between devices.

**Docs**: [anderscan.github.io/justus](https://anderscan.github.io/justus/)

</div>

One soul, many platforms. A peer-to-peer, encrypted app for photos and videos, built on
[`@ekrooh/bare`](https://github.com/AndersCan/ekrooh) — the same app, state, and
photos on Android, iOS, web, and desktop. Justus is also the consumer app that
validates the ekrooh framework's beta (findings are filed as ekrooh issues).

- **Gallery** — photos live in a shared folder, each member writes to their own
  single-writer drive (multi-writer v1 via a creator-mediated registry).
- **Sync** — folders replicate peer-to-peer over Hyperswarm (hyperdrive +
  corestore per app).
- **Videos** — the adding device shrinks a video to H.264 MP4 before it is stored;
  other phones fetch it when someone presses play
  ([ADR 0005](docs/adr/0005-video-format-and-playback.md)).
- **State** — every state machine is a mantaq actor; views read actor
  state through `@mantaq/lit` (lit-html + UnoCSS).

## Architecture

```
apps/web       Gallery UI (lit-html + mantaq + UnoCSS)
apps/backend   Bare worklet: photo store (corestore+hyperdrive+hyperswarm),
               the justus.photos plugin, loopback serving, dev inbox
apps/android   Android host (WebView + Bare worklet + media pick/capture, Media3 video encoder)
apps/ios       iOS host (WebView + Bare worklet + media pick/capture, AVFoundation video encoder)
apps/desktop   macOS and Linux host (system WebView + bare)
packages/core  Shared justus.photos events + types, video limits and MP4 validator (@justus/core)
```

The web layer talks to the worklet over a framed WebSocket (binary protocol);
photos are served out-of-band by the worklet's loopback HTTP server (cookie
auth on device). Media bytes never cross the wire protocol.

## Development

```bash
pnpm install
vp check              # format + lint + typecheck
pnpm run dev          # runs apps/web (Vite :5173) + apps/backend (bare :8080) concurrently
```

Two peers locally: `pnpm run dev:peers` boots two independent worklets (ports
8080/8081, storage `apps/backend/.dev/` and `.dev/peer-1/`) on one local DHT.
Open http://localhost:5173/?peer=0 and http://localhost:5173/?peer=1 in two
tabs; each tab sticks to its peer (sessionStorage). Use `JUSTUS_PEERS=3` for more.

Backend dev details:

- The worklet runs under the `bare` CLI with persistent storage under
  `apps/backend/.dev/` (gitignored), auth off, port 8080, and seeds sample
  photos on first run.
- **Dev-only adds**: use the gallery's **Pick photo** button — it POSTs your
  chosen file to the worklet's own `POST /photos` upload route (Vite-proxied
  in dev), imported within ~2s — or drop a photo into
  `apps/backend/.dev/inbox/` directly. Browser dev has no native picker host.
- `node apps/backend/scripts/dev-invoke.ts photos.status` probes the worklet
  over the protocol.
- `node apps/backend/scripts/local-dht.ts 49737` starts a local DHT bootstrap;
  pass `bootstrap:127.0.0.1:49737` to worklet instances for deterministic
  local P2P.

### System dependencies

The in-browser e2e (`pnpm test:e2e`) boots the **real** Bare worklet, whose
`rocksdb-native` addon links `libatomic.so.1`. That library is **not** shipped
by most base images or dev containers, so the worklet fails at startup with an
opaque native-load error:

```text
Uncaught AddonError: CANNOT_LOAD: Cannot load addon
  '.../node_modules/rocksdb-native/prebuilds/linux-arm64/rocksdb-native.bare'
[cause]: Error: libatomic.so.1: cannot open shared object file
```

Install it before running e2e (or anything that loads the real worklet) on a
Debian/Ubuntu host or CI runner:

```bash
sudo apt-get update && sudo apt-get install -y libatomic1
```

The e2e server fails fast with this hint if the worklet can't boot for a missing
system library (`scripts/e2e-server.ts`). Any CI image that runs `pnpm test:e2e`
must include `libatomic1` (or use a base image that already provides it).

## Software by others

The licenses of the font and of the code that videos brought into the app are printed
at the end of Help in the app, from `apps/web/src/software/`. A new library that ships
in the app gets a text file there and a row in `bundled-software.ts`.

## Status and roadmap

What comes next is in the [roadmap](docs/ROADMAP.md).

See the [wayfinder map](https://github.com/AndersCan/justus/issues/1) for
decisions and remaining work. Agents: read `AGENTS.md`.
