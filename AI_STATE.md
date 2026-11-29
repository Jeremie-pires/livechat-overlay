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
  - `tsc --noEmit` clean, duplication factored, LF enforced by `.gitattributes`.

## Current state
The branch has 26 commits on top of `develop` and is pushed with a PR to `develop`. 537 tests pass, lint and type-check are clean, jscpd duplication is 0.2 %. Prod still runs `main` and builds its image on the host; the prod compose file now also names the GHCR image, so a host timer can pull the weekly rebuild. The desktop app changes need a release.

## Next steps
1. Push the branch, open a PR to `develop`, check CI and the SonarCloud gate.
2. Deploy the backend before any desktop release: the desktop no longer forces `botOnline` on new messages.
3. Desktop release: `-rc` tested on two PCs, release notes chosen first.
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
- 2026-11-28 yt-dlp stays current through a weekly CI rebuild pulled by a host timer, not Watchtower (it needs the Docker socket).
- 2026-11-28 TikTok posts blocked in France get a clear reply; no proxy (free options are unreliable or unsafe).
- 2026-11-28 The prod compose keeps `build: .` next to the GHCR `image:`, so a failed pull never stops the bot.
- 2026-11-28 yt-dlp enables Deno then Node for the JS challenge solver — Deno is recommended upstream; Node keeps local runs working.
- 2026-11-29 Agent skills, slash commands and `skills-lock.json` stay local (gitignored), not versioned with the project.
