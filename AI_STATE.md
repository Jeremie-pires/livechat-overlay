# Project state
_Updated: 2026-11-29_

## Done
- Connection and media reliability audit (2026-11-28) implemented on `fix/connection-media-reliability`:
  - `server:status` broadcast on Discord ready/shard events; rejected `join-room` answers `auth:error` with a reason; presence tracks every socket.
  - `/send` and `/talk` warn when no screen is connected; `/client` refused in DMs.
  - ffprobe sends the original `Host` header, so Discord/CDN durations and `full` work again.
  - yt-dlp: stderr logged, Deno and curl-cffi in the image, retry without cookies, clear reply for TikTok posts blocked in France.
  - CI tags `latest` from `main` only and rebuilds weekly for a fresh yt-dlp.
  - Desktop (unreleased): overlay retry with backoff and on wake-up, lasting token error status, OBS status reset on disconnect.
  - `tsc --noEmit` clean, jscpd at 0 clones (the announce handlers now share `beginOwnerAnnounce`), LF enforced by `.gitattributes`.
- PR #85 merged into `develop`; desktop `v1.3.3-rc.1` published as a pre-release.
- Desktop log file (2026-11-29): `logger.ts` writes the connection timeline to `main.log` in the Electron logs folder (1 MB, one rotated `main.old.log`, tokens redacted); an "Ouvrir les logs" button opens the folder. Shipped as `v1.3.3-rc.2`.

## Current state
`develop` holds the reliability work and the desktop log file; `main` (prod) does not yet. The SonarCloud issue on the unpinned yt-dlp `pip3 install` in the `Dockerfile` was accepted as intended. Locally, 545 tests pass and lint, type-check and jscpd are clean. Prod still runs `main` and builds its image on the host; the prod compose file now also names the GHCR image, so a host timer can pull the weekly rebuild. The desktop app changes need a release.

## Next steps
1. Test `v1.3.3-rc.2` against a backend running `develop` (smoke test list: token, bot restart, sleep, Wi-Fi cut, `/send` without screen, media).
2. Deploy the backend (`develop` to `main`) before handing the rc to beta testers: the desktop no longer forces `botOnline` on new messages.
3. Beta testers send `main.log` with the time of any problem; promote to stable `v1.3.3` once clean.
4. Decide the migration step for one client token per guild (see Open issues).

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
