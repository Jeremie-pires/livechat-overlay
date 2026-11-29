# Project state
_Updated: 2026-11-29_

## Done
- Connection and media reliability audit (2026-11-28, released in 1.3.3): `server:status` broadcast, join rejections with a reason, no-screen warnings, ffprobe `Host` fix, yt-dlp fallbacks, weekly image rebuild, desktop overlay retry with backoff.
- Desktop log file (2026-11-29): `logger.ts` writes the connection timeline to `main.log` in the Electron logs folder (1 MB, one rotated `main.old.log`, tokens redacted); an "Ouvrir les logs" button opens the folder.
- Desktop `1.3.4`: the control window pulls the overlay and server status with `app:get-state`; rc builds no longer downgrade.
- Overlay through the local server (2026-11-29, `1.3.5`): a user's overlay page loaded but its own WebSocket never received anything, while the app's Node socket worked. The overlay window now loads `/client` from the local OBS server, which holds the only backend connection, relays presence events and answers `sync-time` in backend time. The overlay page's console warnings go to `main.log`. The browser autoplay button only shows after a `NotAllowedError`.
- Desktop release CI (PR #88): the notes step fetches the annotated tag; verified on `v1.3.4`, whose release notes are the tag annotation.

## Current state
Released 2026-11-29: backend deployed in prod with 1.3.3; desktop `v1.3.4` (startup status fix, app only) is the current stable release, merged through PRs #89 and #90. Locally, 545 tests pass and lint, type-check and jscpd are clean. Prod builds its image on the host; the prod compose file also names the GHCR image, so a host timer can pull the weekly rebuild.

## Next steps
1. Deploy the backend for the autoplay button change in `client.html`; desktop `1.3.5` (tested as `rc.2` by the affected user) does not need it. Then watch `1.3.5`: ask users with issues for `main.log` and the time of the problem, and cross-check with server logs.
2. Decide the migration step for one client token per guild (see Open issues).

## Open issues
- One client token per user across all guilds (`discordUserId @unique`): `/client` on a second guild invalidates the first. The fix needs a schema change that the startup `prisma db push` refuses without `--accept-data-loss`; same for dropping `Queue.busyRequeueMs`.
- Users with tokens older than the 2026-10-30 reset must run `/client` again.
- Clients do not retry a join rejected with `server_error` or `rate_limited`.
- ffprobe follows HTTP redirects to unchecked hosts (blind, duration only).
- WebSocket-only transport: the polling fallback needs a test through Cloudflare. Tailwind still loads from its CDN.
- `cobalt-dev` is not running on dev. `busyUntil` symptom undocumented. `/stop` has no permission check. Electron v33 is end of life.
- The server still accepts SSH password login; it should switch to key-only.

## Decisions
Older entries: `docs/decisions.md`.
- 2026-11-29 Desktop `v1.3.3` went stable after the rc was tested against a `develop` backend, with the backend deployed first — the app relies on the new `server:status`.
