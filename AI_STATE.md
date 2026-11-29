# Project state
_Updated: 2026-11-29_

## Done
- Connection and media reliability audit (2026-11-28, released in 1.3.3): `server:status` broadcast, join rejections with a reason, no-screen warnings, ffprobe `Host` fix, yt-dlp fallbacks, weekly image rebuild, desktop overlay retry with backoff.
- Desktop log file (2026-11-29): `logger.ts` writes the connection timeline to `main.log` in the Electron logs folder (1 MB, one rotated `main.old.log`, tokens redacted); an "Ouvrir les logs" button opens the folder.
- Desktop startup race (2026-11-29): the control window missed `server:status` sent before it loaded, so the nav dot stayed red with the bot online. `main` now keeps the last overlay and server status and the window pulls it with `app:get-state`; `allowDowngrade` is off so rc builds no longer install an older stable.
- Desktop release CI (PR #88, `develop` only): the notes step now fetches the annotated tag, because `actions/checkout` left it pointing at the commit and `v1.3.3` showed the merge commit message (its release notes were fixed by hand).

## Current state
Released 2026-11-29: `develop` merged into `main` (PR #87), backend deployed in prod, desktop `v1.3.3` published as a stable release (auto-update). Locally, 545 tests pass and lint, type-check and jscpd are clean. Prod builds its image on the host; the prod compose file also names the GHCR image, so a host timer can pull the weekly rebuild.

## Next steps
1. Watch the first days of `v1.3.3`: ask users with issues for `main.log` and the time of the problem, and cross-check with server logs.
2. Bring PR #88 to `main` with the next release, and check that the next desktop tag publishes its annotation as release notes.
3. Decide the migration step for one client token per guild (see Open issues).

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
