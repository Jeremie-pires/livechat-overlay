# Project state
_Updated: 2026-12-18_

## Done
- Desktop `1.3.5`: the overlay window loads `/client` from the local OBS server, which holds the only backend connection, relays presence events and answers `sync-time` in backend time. Overlay page console errors go to `main.log`.
- Desktop `1.3.6`: disabling the overlay no longer hangs (`stopLocalServer` calls `closeAllConnections()` after `close()`). Confirmed working in the packaged app.
- `client.html`: the browser autoplay button only shows after `play()` fails with `NotAllowedError`. Deployed and confirmed working.
- Desktop media appearance (branch `feat/overlay-appearance`, not released): a media opacity slider and a "Texte du média" tab (caption size, opacity, color, outline). Stored in `settings.appearance`, applied by the local server to the overlay and OBS alike. No backend change.
- Unit tests for the desktop client: `local-server.test.ts` runs the relay against a fake Socket.IO backend; `main-ipc.test.ts` loads `main.ts` with Electron mocked and drives its IPC handlers.

## Current state
Desktop `v1.3.6` is the stable release on `main` and the backend in prod is up to date. Every user has a clean, working version: the priority is to break nothing, through small and safe changes only. Older desktop versions still load the remote `/client` page, so `client.html` keeps its `livechatOverlay` bridge calls. 598 tests pass, type-check and jscpd are clean; `local-server.ts` has 4 pre-existing prettier errors.

## Next steps
1. Test `feat/overlay-appearance` for real (overlay window and OBS source side by side), merge its PR, then tag `v1.3.7-rc.1` (ask for the release notes first) and promote to stable once validated.
2. Fix the dashboard latency figures in `/api/stats` and the dashboard only, without touching the worker: average every figure over the same recent samples, leave out steps that did not happen, rename "Ingestion", drop "Emit", show the display delay with the 1.2 s lead. Waiting for approval.
3. Watch `1.3.6`: ask users with issues for `main.log` and the time of the problem, and cross-check with server logs.

## Open issues
- Dashboard latency: the headline average is all-time while the sparkline average covers the last 50 messages; sub-averages count messages where the step did not happen as 0 ms; "ingestion" also includes the `deferReply` round trip and the Discord clock offset; "emit" only times the synchronous `emit()` call; the total leaves out the 1.2 s display lead time.
- `commandHandlers.test.ts` "defers reply before any async work" timed out once in a full run, then passed.
- The browser and OBS `/client` pages still connect directly to the backend; the polling fallback needs a test through Cloudflare.
- `cobalt-dev` is not running on dev.
- The server still accepts SSH password login; it should switch to key-only.

## Decisions
Older entries: `docs/decisions.md`.
- 2026-12-18 Media appearance is applied by the desktop local server (CSS injected into the proxied page, live updates over its own socket), not by `client.html`: no backend deploy, and the overlay and OBS share one path. The outline uses a ring of `text-shadow`, which older OBS Chromium renders, not `-webkit-text-stroke`.
