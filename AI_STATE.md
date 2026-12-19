# Project state
_Updated: 2026-12-19_

## Done
- Desktop `1.3.5` and `1.3.6`: the overlay window loads `/client` from the local OBS server, which holds the only backend connection; disabling the overlay no longer hangs. Confirmed working in the packaged app.
- Desktop media appearance (PR #97, branch `feat/overlay-appearance`, not released): a media opacity slider and a "Texte du média" tab (caption size, opacity, color, outline). Stored in `settings.appearance`, applied by the local server to the overlay and OBS alike. No backend change.
- Desktop update prompt (PR #97, not released): when an update finishes downloading, the control window is shown and focused, and its taskbar button flashes until it gets focus, so users who start the app in the tray see the update modal. Only takes effect from the version after the one that ships it. The in-app changelog lists stable releases only.
- PR #97 CI: the desktop client dependencies are installed for its tests, and the pnpm overrides were raised (cross-spawn, engine.io, minimatch, vite, ws) to clear the Trivy findings. Tests and Docker pass.
- Desktop client unit tests: `local-server.test.ts` (relay against a fake backend) and `main-ipc.test.ts` (IPC handlers with Electron mocked).

## Current state
Desktop `v1.3.6` is the stable release on `main` and the backend in prod is up to date. The priority is to break nothing, through small and safe changes only. Older desktop versions still load the remote `/client` page, so `client.html` keeps its bridge calls. 600 tests pass, type-check and jscpd are clean; `local-server.ts` and `main.ts` have pre-existing lint errors.

## Next steps
1. `v1.3.7-rc.1` (media appearance) is published as a pre-release. The update prompt is added and the version bumped to `1.3.7-rc.2`: push and tag it, test, retarget PR #97 to `develop` and merge it, open the `develop` to `main` PR, then tag stable `v1.3.7` from `main`. Installing rc.2 and then publishing stable `1.3.7` exercises the update prompt for real.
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
- 2026-12-18 The Sonar XSS on `serveClientPage` is marked Safe rather than hidden by a Buffer rewrite: the URL is fixed, so a rewrite would only evade the analyzer.
