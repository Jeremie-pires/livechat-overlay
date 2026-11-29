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
- Branch pushed and PR #85 opened to `develop`; local agent tooling and a stray root `main.js` are now gitignored.

## Current state
PR #85 (26 commits on top of `develop`) is open and not merged. All checks pass: CI `quality-and-tests`, `docker` and the SonarCloud gate (its only security issue, the unpinned yt-dlp `pip3 install` in the `Dockerfile`, was accepted as intended). Locally, 537 tests pass and lint, type-check and jscpd are clean. Prod still runs `main` and builds its image on the host; the prod compose file now also names the GHCR image, so a host timer can pull the weekly rebuild. The desktop app changes need a release.

## Next steps
1. Merge PR #85 into `develop`, then test on dev.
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
- 2026-11-28 yt-dlp enables Deno then Node for the JS challenge solver — Deno is recommended upstream; Node keeps local runs working.
- 2026-11-29 Agent skills, slash commands and `skills-lock.json` stay local (gitignored), not versioned with the project.
