# Frame

Wall dashboard for a PF1007L photo frame: Today (clock, colour-coded weather, today and tomorrow), Calendar (day and week), Shopping list with "Buy again", Media controls and Ready to Watch, Logbook for maintenance and warranties, detail sheets for events and the weather, and an Ambient clock with optional daytime photos after idle time. One Bun process serves the SPA and an Effect RPC endpoint at `/rpc`.

The layout and type are adapted from Wes Bos's [photo-frame-dashboard](https://github.com/wesbos/photo-frame-dashboard) (MIT, © Wes Bos). No code was copied; the views were rewritten for Foldkit.

## Layout

- `src/app.ts` — shared adapter and RPC handler composition.
- `src/main.ts` — Bun server entry point for local development, preflight, and the deployed container (`dist/server.mjs`).
- `Dockerfile` — packages the built server and SPA in the `garage-frame` image.
- `src/server.ts` — routes: `GET /health` (readiness and build id), `POST /rpc`, `GET /media/art/<entity>` (artwork proxy for configured players), `GET /api/immich/photo/<assetId>`, `GET /api/media-feed/poster/<titleId>`, and the SPA (from disk or embedded assets) with an `index.html` fallback.
- `src/handlers.ts` — RPC handlers; map upstream failures to a credential-free `UpstreamUnavailable`.
- `src/calendar/` — Google Calendar API adapter: service-account sign-in, expanded events with their Google colours, a 5-minute cache per window, and a stale fallback.
- `src/home-assistant/` — weather, shopping list, and media adapter over Home Assistant REST; `media.ts` owns the media configuration, state mapping, and action allowlist.
- `src/immich/` — reads the configured album and proxies image previews.
- `src/media-feed/` — reads available Seerr requests and proxies poster thumbnails.
- `src/shared/` — schemas and the RPC group shared with the browser (imported as `#shared`).
- `web/` — Foldkit SPA: `main.ts` (Model, update, subscriptions), `message.ts`, `command.ts`, `view.ts` (root view) and `view/` (screen and shared rendering modules).
- `scripts/check-webview-compat.ts` — fails the build if `web/dist` uses features WebView 106 lacks.
- `scripts/preflight.ts` — opens the built SPA in Chromium 106 with synthetic data.

## Configuration

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `GOOGLE_CALENDAR_ID` | yes | none | Calendar ID of the family calendar (Google Calendar settings, "Integrate calendar") |
| `GOOGLE_SERVICE_ACCOUNT_KEY` | yes | none | Redacted JSON key file of a Google service account the calendar is shared with |
| `GOOGLE_CALENDAR_COLOR` | no | none | The calendar's colour as `#rrggbb`, shown for events with no label or colour of their own; without it they stay neutral |
| `LOGBOOK_URL` | no | none | Logbook base URL, for example `https://logbook.vessia.net`. Set it to show due items and record maintenance on the Logbook screen. |
| `LOGBOOK_ACCESS_CLIENT_ID` | no | none | Cloudflare Access service token client ID for Logbook |
| `LOGBOOK_ACCESS_CLIENT_SECRET` | no | none | Redacted Cloudflare Access service token client secret for Logbook |
| `HOME_ASSISTANT_URL` | yes | none | Home Assistant base URL, for example `http://192.0.2.10:8123` |
| `HOME_ASSISTANT_TOKEN` | yes | none | Redacted long-lived access token; a non-admin user is enough |
| `HOME_ASSISTANT_WEATHER_ENTITY` | no | `weather.forecast_home` | Weather entity |
| `HOME_ASSISTANT_SHOPPING_ENTITY` | no | `todo.shopping_list` | To-do entity shown as the shopping list |
| `HOME_ASSISTANT_MEDIA_PLAYERS` | no | none | Media screen cards in order, comma-separated. Each entry is `media_player.x` (controls from Home Assistant's supported features) or `media_player.x=power+volume+mute` (only these; tokens: `power`, `playback`, `volume`, `mute`, `source`). The literal `zones` places the speaker card; without it the card goes last |
| `HOME_ASSISTANT_SPEAKER_ZONES` | no | none | Comma-separated `switch.*` speaker zones shown as toggles |
| `HOME_ASSISTANT_SPEAKERS_ALL_ON` | no | none | `button.*` pressed by the speaker card's "All on" |
| `HOME_ASSISTANT_SPEAKERS_ALL_OFF` | no | none | `button.*` pressed by the speaker card's "All off" |
| `HOME_ASSISTANT_SPOTIFY_PLAYER` | no | none | `media_player.*` from Home Assistant's Spotify integration. The now-playing card has playback controls and a "Play on" device picker. Use a device card to change the volume. |
| `HOME_ASSISTANT_MUSIC_PRESET_SCRIPT` | no | none | Home Assistant `script.*` that accepts `media_id` and `media_type` |
| `HOME_ASSISTANT_MUSIC_PRESETS` | no | none | JSON array of Quick Play presets in display order. Each entry has a unique `id`, a `label`, a `mediaId`, and an optional `mediaType` that defaults to `playlist` |
| `IMMICH_URL` | no | none | Immich origin |
| `IMMICH_API_KEY` | no | none | Redacted key with access to the selected album and its image previews |
| `IMMICH_ALBUM_ID` | no | none | Album UUID |
| `SEERR_URL` | no | none | Seerr origin |
| `SEERR_API_KEY` | no | none | Redacted key for reading requests and title details |
| `FRAME_TIMEZONE` | no | `America/New_York` | Household IANA timezone |
| `FRAME_PORT` | no | `8080` | HTTP listen port |
| `FRAME_WEB_ROOT` | no | `web/dist` | Directory holding the built SPA |
| `FRAME_BUILD_ID` | no | `index.html` fingerprint | Override for the build ID that `/health` reports |
| `FRAME_ENV_FILE` | no | none | Dotenv file read for every variable above that the process environment does not set; the deployed container sets it |

The server accepts media changes only for these entities and only the listed controls; anything else is refused with `MediaActionRejected`. Artwork is fetched by the server from Home Assistant's media player proxy, so the frame never needs to reach Home Assistant. An invalid media entry fails startup with `FRAME_ENV_INVALID`.

Supply credentials through the frame host's env file, never through command arguments, images, repository files, or logs.

### Quick Play

Set both Quick Play variables in `FRAME_ENV_FILE`. For example:

```dotenv
HOME_ASSISTANT_MUSIC_PRESET_SCRIPT=script.play_demo_preset
HOME_ASSISTANT_MUSIC_PRESETS=[{"id":"morning","label":"Morning Mix","mediaId":"library://playlist/101"}]
```

The buttons show the presets in the order you set. Frame sends the selected ID to the server. The server calls the configured script with the media ID and media type. The browser receives only preset IDs and labels.

To show Music Assistant artwork and transport controls, add the Music Assistant player to `HOME_ASSISTANT_MEDIA_PLAYERS` with `=playback`. Use the receiver entry for power, volume, mute, and source.

### Ambient photos

Set all three `IMMICH_*` variables to enable photos. Share the album with the account that owns the API key. Frame uses the Immich metadata search API to read image IDs from the album and caches them for 15 minutes.

The slideshow runs only in Ambient from 07:00 to 21:00 in `FRAME_TIMEZONE`. It changes photos every 75 seconds and preloads one preview at a time. The plain clock appears at night and while a preview is unavailable.

### Ready to Watch

Set both `SEERR_*` variables to enable Ready to Watch. Frame checks Seerr every five minutes for available requests and shows up to five movies or series on Media. It uses Seerr's availability timestamp or the request's last update time if Seerr supplies no availability timestamp. The Today pill opens Media and expires after 48 hours.

The server needs access to Immich, Seerr, and `image.tmdb.org`. The tablet loads previews and posters from the Frame server.

### Logbook access

If Cloudflare Access protects Logbook, set both service token variables. Frame reads `/frame/due` on startup and every hour. The server caches a report for one hour and serves the last good report if a request fails. The Logbook screen shows "All caught up" when the report is empty or `LOGBOOK_URL` is unset.

The **Pending repairs** section includes open one-time work even when it has no due date. Tap an asset name to open its record in Logbook. A repair completed in Logbook leaves Frame on its next fresh report.

To record scheduled maintenance, tap **Done**, then **Confirm**. Frame sends the completion to Logbook and refreshes the report.

### Google Calendar access

The frame reads the calendar as a Google service account, so it sees each event's colour as set in Google Calendar.

1. In a Google Cloud project, enable the Google Calendar API and create a service account. Give it no project roles.
2. Create a JSON key for the service account. Store the whole file as `GOOGLE_SERVICE_ACCOUNT_KEY`.
3. In Google Calendar, share the family calendar with the service account's email address and select "Make changes to events". Google sends `colorId` only to accounts that can change events; with "See all event details" every event arrives uncoloured. The frame still only reads, because it requests the `calendar.readonly` scope.
4. Copy the calendar ID from the calendar's "Integrate calendar" settings into `GOOGLE_CALENDAR_ID`.
5. Optionally set `GOOGLE_CALENDAR_COLOR` to the calendar's colour as Google shows it to you. Google keeps a calendar's colour per viewer, so the service account cannot read yours.

The frame colours each event as Google Calendar does: its label colour, then its classic colour, then the calendar's colour. Label and event colour changes in Google appear within five minutes.

To revoke access, delete the key in Google Cloud or remove the service account from the calendar's sharing settings.

## Development

```sh
bun run --filter '@garage/frame' typecheck
bun run --filter '@garage/frame' test
bun run --filter '@garage/frame' build          # vite build + WebView 106 check
bun run --filter '@garage/frame' dev            # server on :8080 (needs the variables above)
bun run --filter '@garage/frame' dev:web        # vite on :5173, proxies /rpc to :8080
```

## Build and check the image

Run these commands at the Garage repository root. The preflight requires Nix on x86-64 Linux.

```sh
bun install --frozen-lockfile
bun run --filter '@garage/frame' build
bun run --filter '@garage/frame' preflight
docker build --tag garage-frame:local apps/frame
```

The build checks the JavaScript and CSS for WebView 106 compatibility. The preflight opens the built SPA in Chromium 106. It uses synthetic data to check Today, Calendar, Shopping, Media, and Logbook. The Docker build uses `apps/frame` as its context and copies `dist/server.mjs` and `web/dist` into the image.

## Publish and run on hearth

The [Frame image workflow](../../.github/workflows/frame-image.yml) publishes `ghcr.io/michaelvessia/garage-frame:sha-<full-commit-sha>` for builds on `master`. The current `master` commit also gets the `latest` tag. The workflow summary gives the digest reference `ghcr.io/michaelvessia/garage-frame@sha256:<digest>`.

Pin that digest in the `garage-frame` NixOS container configuration for `hearth`. To roll back, pin the previous digest. The container exposes port 8080 for LAN clients and runs as UID and GID 65532. Mount the root-owned `/opt/garage-frame/frame.env` read-only at `/run/garage-frame/frame.env` and set `FRAME_ENV_FILE` to that path. Give GID 65532 read access to the host file. Keep credentials on `hearth`.

The frame polls `/health` every five minutes. It reloads the page when the build ID changes.

## The frame picks up deploys by itself

The server reports its build id from `/health` and stamps it into the page it serves. The SPA polls `/health` every five minutes and reloads when the id changes. During a deploy the frame keeps showing its last data with an "Offline" marker in the rail, retries, and reloads itself if the app never mounts.

## The frame

Point the kiosk at `http://<host>:8080/`. Constraints found on the device:

- Android System WebView 106 (after replacing the stock WebView 44): no CSS nesting, `:has()`, `oklch()`, `color-mix()`, dynamic viewport units, or JavaScript APIs newer than Chrome 106.
- It rejects 4- and 8-digit hex colours, so the CSS build target is `chrome61`.
- 1280 × 800 at density 160; layouts assume that viewport and do not scroll the page.
- No Let's Encrypt root in the stock trust store, so plain HTTP on the LAN is the default.
