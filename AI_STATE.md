# Project state
_Updated: 2026-11-29_

## Done
- Desktop `1.3.4`: the control window pulls the overlay and server status with `app:get-state` after loading, `main.log` records `control window ready` and overlay `server:status` changes; rc builds no longer downgrade. Release CI publishes the tag annotation as notes.
- Desktop `1.3.5`, stable on 2026-11-29 after `1.3.5-rc.2` was tested by the affected user: one user's overlay page loaded but its own WebSocket never received anything (no media, red status dot), while the app's Node socket worked. The overlay window now loads `/client` from the local OBS server, which holds the only backend connection, relays presence events and answers `sync-time` in backend time. Overlay page console errors go to `main.log`.
- Desktop `1.3.6`: disabling the overlay no longer hangs. Chromium keeps preconnected sockets to the local server that never send a request, so `stopLocalServer` now calls `closeAllConnections()` after `close()`.
- `client.html`: the browser autoplay button only shows after `play()` fails with `NotAllowedError`. It is merged but not yet deployed.

## Current state
Desktop `v1.3.6` is the stable release on `main`. The backend in prod still runs the 1.3.3 code; the only backend change since then is the autoplay button. Older desktop versions still load the remote `/client` page, so `client.html` keeps its `livechatOverlay` bridge calls. Locally, 545 tests pass and lint, type-check and jscpd are clean.

## Next steps
1. Deploy the backend for the autoplay button change.
2. Watch `1.3.6`: ask users with issues for `main.log` and the time of the problem, and cross-check with server logs.
3. Decide the migration step for one client token per guild (see Open issues).

## Open issues
- One client token per user across all guilds (`discordUserId @unique`): `/client` on a second guild invalidates the first. The fix needs a schema change that the startup `prisma db push` refuses without `--accept-data-loss`; same for dropping `Queue.busyRequeueMs`.
- Users with tokens older than the 2026-10-30 reset must run `/client` again.
- Clients do not retry a join rejected with `server_error` or `rate_limited`.
- ffprobe follows HTTP redirects to unchecked hosts (blind, duration only).
- Why the affected user's Chromium WebSocket failed silently is unknown; the local relay avoids it. The browser and OBS `/client` pages still connect directly. The polling fallback needs a test through Cloudflare. Tailwind still loads from its CDN.
- `local-server.ts` and the IPC wiring in `main.ts` have no unit tests.
- `cobalt-dev` is not running on dev. `busyUntil` symptom undocumented. `/stop` has no permission check. Electron v33 is end of life.
- The server still accepts SSH password login; it should switch to key-only.

## Decisions
Older entries: `docs/decisions.md`.
- 2026-11-29 The desktop overlay loads `/client` through the local server instead of the backend — one Node connection per app works on networks where the overlay page's own WebSocket fails, and the OBS path already proved it.
