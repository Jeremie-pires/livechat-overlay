# Decisions archive

Older entries moved out of `AI_STATE.md` to keep it short. Append only.

- 2026-10-28 Socket auth requires DB token lookup on every join — avoids stateful in-memory token map, consistent with Prisma session model.
- 2026-10-28 `discordUserId String @unique` instead of `@@unique([discordUserId, guildId])` — one active token per user globally simplifies revocation and avoids stale multi-guild sessions.
- 2026-10-28 zod CVE-2023-54404 suppressed in `.trivyignore` — fix requires zod v4 (breaking API change); accepted risk pending migration.
- 2026-10-28 Prisma binary invoked directly (`/app/node_modules/.bin/prisma`) not via `node` or shell PATH — the `.bin/prisma` file is a shell wrapper, not a JS entry point.
- 2026-10-28 VPS SQLite dev DB at `/data/sqlite-dev.db` (not `/data/sqlite.db`) — separate volume for dev container.
- 2026-10-29 `auth:error` socket event propagated full chain to Electron toast — uses existing `showStatusToast('error', ...)` infrastructure.
- 2026-10-29 OBS browser source loads `client.html` via `local-server.ts` on `localhost:3001`; PC overlay connects directly to backend URL — two separate paths.
- 2026-10-30 socket.io client for `client.html` comes from the CDN, not the local server: a packaged ASAR has no `client-dist`, and engine.io intercepts `/socket.io/*` anyway. Do not reintroduce a same-origin socket.io.js for OBS.
- 2026-10-30 RC.12 synthesizes `server:status { botOnline: true }` on first `new-message` in local-server — workaround for backend sending status before OBS browser source connects; real status from backend still overrides it.
- 2026-10-30 `/api/video` failure from OBS is a CORS rejection of `http://localhost:3001`, not an extraction failure — the fix belongs in the backend CORS policy, not in yt-dlp/cobalt.
- 2026-10-30 Cleanup (B) limited to the `?debug=1` overlay — the `botOnline` synthesis, UA strip and WebSocket-only transport stay until each can be retested on a packaged build; removing them blind risks breaking OBS or the Cloudflare path.
- 2026-10-30 Third-party actions are pinned to a commit SHA and CDN scripts carry SRI — SonarCloud fails the security gate otherwise.
- 2026-10-31 A custom duration is checked twice: numeric values before content extraction (no yt-dlp call for a typo), `full` after it (needs the URL's duration). `full` is capped at 3600 s like numeric values — the client never plays longer, and an uncapped value kept the guild busy after playback ended.
- 2026-10-31 `full` on content without a duration (image, text) still answers with the generic "between 1 and 3600 seconds" message — a dedicated message needs a new i18n key, deferred.
- 2026-10-31 SSRF audit: `url-guard` now also blocks 0/8, 192.0.0/24, 198.18/15, 224+/240+, IPv6 multicast and 6to4 wrapping a private IPv4. Two blind or low-risk gaps are accepted: ffprobe follows HTTP redirects (only a duration leaks; piping the stream would break mp4 files with a trailing index) and `/api/video` follows CDN redirects (the URL comes from yt-dlp/cobalt on whitelisted hosts).
- 2026-10-31 The worker skips busy guilds when selecting the next message instead of requeuing it at `now + 250 ms`: requeuing reshuffled a guild's messages. `executionDate` is never rewritten. Backpressure is now `previous busyUntil − executionDate`, computed at claim time.
- 2026-10-31 The local OBS server keeps answering `sync-time` with the PC clock, not the backend clock. The drift is under a second with Windows NTP sync and the 1.2 s display lead absorbs it; a fix would need a desktop release and an OBS retest for no visible gain.
- 2026-10-30 The prod schema change needs `prisma db push --accept-data-loss` once, after emptying `ClientSession` — the startup `db push` refuses the new unique constraint without the flag.
- 2026-11-01 The initial player volume goes through the `volume` attribute of the target element: Vidstack 1.12.13 only reads props at setup.
- 2026-11-01 A YouTube link's duration is fetched with yt-dlp only for `full`.
- 2026-11-14 `trustProxy` lists trusted proxy ranges instead of a hop count. `CF-Connecting-IP` is not used because the origin is reachable without Cloudflare, so the header could be forged.
- 2026-11-14 The SonarCloud S1313 alerts on the Cloudflare ranges are accepted rather than moving the list to a data file — the ranges are public and only select which `X-Forwarded-For` hop to trust.
- 2026-11-14 The reverse proxy rejects non-Cloudflare sources on HTTPS; port 80 stays open — certificate renewal may use HTTP-01.
- 2026-11-28 yt-dlp stays current through a weekly CI rebuild pulled by a host timer, not Watchtower (it needs the Docker socket).
- 2026-11-28 TikTok posts blocked in France get a clear reply; no proxy (free options are unreliable or unsafe).
- 2026-11-28 The prod compose keeps `build: .` next to the GHCR `image:`, so a failed pull never stops the bot.
- 2026-11-28 yt-dlp enables Deno then Node for the JS challenge solver — Deno is recommended upstream; Node keeps local runs working.
- 2026-11-29 The desktop log file uses a small in-house logger (`desktop-client/src/logger.ts`) instead of `electron-log` — no new dependency for an append-and-rotate file.
- 2026-11-29 Agent skills, slash commands and `skills-lock.json` stay local (gitignored), not versioned with the project.
- 2026-11-29 The SonarCloud issue on the unpinned yt-dlp install is accepted, not fixed by pinning — yt-dlp must track upstream fixes through the weekly rebuild.
- 2026-11-29 Desktop `v1.3.3` went stable after the rc was tested against a `develop` backend, with the backend deployed first — the app relies on the new `server:status`.
- 2026-11-29 The desktop overlay loads `/client` through the local server instead of the backend — one Node connection per app works on networks where the overlay page's own WebSocket fails, and the OBS path already proved it.
- 2026-12-02 One client token per Discord user across all guilds (`discordUserId @unique`) is intended: a user runs the client for one server at a time, which keeps it simple to manage.
- 2026-12-02 Left as is, low value or risk for a stable product: `/stop` open to every member, ffprobe following redirects, no retry on a rejected join (restarting the client fixes it), Tailwind from its CDN, Electron 33 (the app only shows our own pages), the unused `Queue.busyRequeueMs` column.
- 2026-12-18 Media appearance is applied by the desktop local server (CSS injected into the proxied page, live updates over its own socket), not by `client.html`: no backend deploy, and the overlay and OBS share one path. The outline uses a ring of `text-shadow`, which older OBS Chromium renders, not `-webkit-text-stroke`.
