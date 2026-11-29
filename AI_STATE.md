# Project state
_Updated: 2026-11-29_

## Done
- Connection and media reliability audit (2026-11-28):
  - `server:status` broadcast on Discord ready/shard events; rejected `join-room` answers `auth:error` with a reason; presence tracks every socket.
  - `/send` and `/talk` warn when no screen is connected; `/client` refused in DMs.
  - ffprobe sends the original `Host` header, so Discord/CDN durations and `full` work again.
  - yt-dlp: stderr logged, Deno and curl-cffi in the image, retry without cookies, clear reply for TikTok posts blocked in France.
  - CI tags `latest` from `main` only and rebuilds weekly for a fresh yt-dlp.
  - Desktop: overlay retry with backoff and on wake-up, lasting token error status, OBS status reset on disconnect.
  - `tsc --noEmit` clean, jscpd at 0 clones (the announce handlers now share `beginOwnerAnnounce`), LF enforced by `.gitattributes`.
- Desktop log file (2026-11-29): `logger.ts` writes the connection timeline to `main.log` in the Electron logs folder (1 MB, one rotated `main.old.log`, tokens redacted); an "Ouvrir les logs" button opens the folder.

## Current state
Released 2026-11-29: `develop` merged into `main` (PR #87), backend deployed in prod, desktop `v1.3.3` published as a stable release (auto-update). The SonarCloud issue on the unpinned yt-dlp `pip3 install` in the `Dockerfile` was accepted as intended. Locally, 545 tests pass and lint, type-check and jscpd are clean. Prod builds its image on the host; the prod compose file also names the GHCR image, so a host timer can pull the weekly rebuild.

## Next steps
1. Watch the first days of `v1.3.3`: ask users with issues for `main.log` and the time of the problem, and cross-check with server logs.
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
- 2026-11-29 Agent skills, slash commands and `skills-lock.json` stay local (gitignored), not versioned with the project.
