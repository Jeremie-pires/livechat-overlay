# Project state
_Updated: 2026-12-19_

## Done
- Desktop `1.3.5` and `1.3.6`: the overlay window loads `/client` from the local OBS server, which holds the only backend connection; disabling the overlay no longer hangs. Confirmed working in the packaged app.
- Desktop media appearance (PR #97, branch `feat/overlay-appearance`, not released): a media opacity slider and a "Texte du média" tab (caption size, opacity, color, outline). Stored in `settings.appearance`, applied by the local server to the overlay and OBS alike. No backend change.
- PR #97 CI: the desktop client dependencies are installed for its tests, and the pnpm overrides were raised (cross-spawn, engine.io, minimatch, vite, ws) to clear the Trivy findings. Tests and Docker pass.
- Desktop client unit tests: `local-server.test.ts` (relay against a fake backend) and `main-ipc.test.ts` (IPC handlers with Electron mocked).

## Current state
Desktop `v1.3.6` is the stable release on `main` and the backend in prod is up to date. The priority is to break nothing, through small and safe changes only. Older desktop versions still load the remote `/client` page, so `client.html` keeps its bridge calls. 598 tests pass, type-check and jscpd are clean; `local-server.ts` has 4 pre-existing prettier errors.

## Next steps
1. PR #97 is green (the Sonar XSS was closed as a false positive) and the desktop version is bumped to `1.3.7-rc.1`. Push the tag `v1.3.7-rc.1`, test the overlay and OBS side by side, then merge and promote to stable `1.3.7`.
2. Fix the dashboard latency figures in `/api/stats` and the dashboard only, without touching the worker. Waiting for approval.
3. Watch `1.3.6`: ask users with issues for `main.log` and the time of the problem, and cross-check with server logs.

## Open issues
- Dashboard latency: the headline average is all-time while the sparkline covers the last 50 messages; sub-averages count skipped steps as 0 ms; "ingestion" includes the `deferReply` round trip; "emit" only times the synchronous call; the total leaves out the 1.2 s display lead.
- `commandHandlers.test.ts` "defers reply before any async work" timed out once in a full run, then passed.
- The browser and OBS `/client` pages still connect directly to the backend; the polling fallback needs a test through Cloudflare.
- `cobalt-dev` is not running on dev.
- The server still accepts SSH password login; it should switch to key-only.

## Decisions
Older entries: `docs/decisions.md`.
- 2026-12-18 Media appearance is applied by the desktop local server (CSS injected into the proxied page, live updates over its own socket), not by `client.html`: no backend deploy, and the overlay and OBS share one path. The outline uses a ring of `text-shadow`, which older OBS Chromium renders, not `-webkit-text-stroke`.
- 2026-12-18 The Sonar XSS on `serveClientPage` is marked Safe rather than hidden by a Buffer rewrite: the URL is fixed, so a rewrite would only evade the analyzer.
