# Project state
_Updated: 2026-11-28_

## Done
- Branch `fix/connection-media-reliability` (not pushed yet) fixes the connection and media issues found in the 2026-11-28 audit:
  - `server:status` is broadcast on Discord ready/shard events, so clients that connect during a restart no longer stay red.
  - Rejected `join-room` answers `auth:error` with a reason; presence tracks every socket (overlay + OBS); `/send` and `/talk` warn when no screen is connected.
  - ffprobe sends the original `Host` header (Discord/CDN durations and `full` work again) and only accepts http(s).
  - yt-dlp: stderr logged, Deno + curl-cffi in the image, retry without cookies, clear reply for TikTok posts blocked in France, version logged at boot.
  - CI tags `latest` from `main` only, rebuilds weekly for a fresh yt-dlp; example host timer in `docs/infra/`.
  - socket.io client served by the backend; `/client` refused in DMs.
  - Desktop (unreleased): overlay retry with backoff and on wake-up, lasting token error status, OBS status reset on disconnect, volume on connect.
  - `tsc --noEmit` has 0 errors; jscpd clones factored; `.gitattributes` forces LF.
- 537 tests pass.

## Next steps
1. Push the branch, open a PR to `develop`, check CI and the SonarCloud gate.
2. Deploy the backend before any desktop release (the desktop no longer forces `botOnline` on new messages).
3. Desktop release: `-rc` tested on two PCs, release notes asked first.
4. Server: optional weekly image update timer (needs `docker login ghcr.io` if the package is private); add an SSH key, then disable password login.

## Open issues
- One client token per user across all guilds (`discordUserId @unique`): `/client` on a second guild invalidates the first. The fix needs a schema change that `prisma db push` (run at container start) refuses without `--accept-data-loss`; a migration step must be decided. Same for dropping `Queue.busyRequeueMs`.
- Users with tokens older than the 2026-10-30 reset must run `/client` again.
- Rejected joins (`server_error`, `rate_limited`) are not retried by the clients.
- ffprobe follows HTTP redirects to unchecked hosts (blind, duration only).
- WebSocket-only transport: polling fallback needs a test through Cloudflare. Tailwind still loads from its CDN.
- `cobalt-dev` is not running on dev. `busyUntil` symptom undocumented. `/stop` has no permission check. Electron v33 is end of life.
- Untracked local files (`.agents/`, `.claude/`, `main.js`, `skills-lock.json`): versioning not decided.

## Decisions
Older entries: `docs/decisions.md`.
- 2026-11-14 The reverse proxy rejects non-Cloudflare sources on HTTPS; port 80 stays open — certificate renewal may use HTTP-01.
- 2026-11-28 yt-dlp stays current through a weekly CI rebuild pulled by a host timer, not Watchtower (it needs the Docker socket).
- 2026-11-28 TikTok posts blocked in France get a clear reply; no proxy (free options are unreliable or unsafe).
- 2026-11-28 The prod compose keeps `build: .` next to the GHCR `image:`, so a failed pull never stops the bot.
