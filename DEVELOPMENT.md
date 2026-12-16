# Development

Everything here is for working on the app. If you only want to install and watch it, [README.md](README.md) is enough.

## Running it without a TV

The demo page is built from the app's own `index.html` by `demo/build.sh`, so it loads the real player scripts against a mocked `webapis.avplay`, so the UI, the menu, the transitions and the failure paths all work in a desktop browser.

```bash
bash demo/build.sh site && python3 -m http.server -d site 8080
# open http://localhost:8080/
```

Over plain http it plays the browser-decodable H.264 1080p variant of each video. Over https it cannot: Apple redirects the aerials on `sylvan.apple.com` from http to https, and signs that host with an Apple CA that browsers outside Apple's systems do not trust, so an https page can load neither scheme. On https the simulator falls back to a still frame of each video (committed under `demo/assets/thumbs`, regenerate with `bash tools/make-thumbs.sh --demo`), which is what the [published demo](https://aerial.jeansouza.dev/) shows. Append `?stills` to see that mode locally.

| Key | Action |
|---|---|
| `Enter` | Open menu |
| `Space` | Pause |
| `→` | Next video |
| `Esc` | Close menu |

A console 404 for `js/local-config.js` is expected. The file is optional and untracked.

The demo published to GitHub Pages is built by `demo/build.sh`, which the Pages workflow also calls, so what you check locally is what the site serves.

## Developer mode on the TV

Type `12345` on the remote to reveal the developer rows in the settings menu. Typing it again hides them and turns the custom server off.

| Setting | Values | Notes |
|---|---|---|
| Use custom server | Yes, No | Play from a LAN server instead of Apple's CDN |
| Files location | URL | The LAN server's address |
| Settings stored in | read-only | Which storage backend is actually in use |

With developer mode on, `0` toggles the on-screen debug board. The board is the only way to see what the app is doing on a retail TV: the restricted sdb shell returns no console output, so `sdb dlog` will not show you app logs. The board reports the storage probe results, the playlist state, and the last events.

## Playing from a LAN server

Hosting the videos yourself removes Apple's CDN as a failure source. Create `js/local-config.js`, using `js/local-config.example.js` as the shape. The file is gitignored and must stay that way; it holds your LAN address and, if you use telemetry, a client token.

```js
var AERIAL_LOCAL_SERVER = 'http://<host>:<port>';
```

A deployment that ships this address uses it first and keeps the catalog URL as a fallback, so a server that goes down costs a retry rather than the video. Serve the files flat, named exactly as the catalog's basenames, from a server that supports byte ranges.

## Telemetry

Off by default, and no credentials are in the repository. Enable it in the same untracked file:

```js
var AERIAL_TELEMETRY = { clientToken: '<datadog client token>', site: 'datadoghq.com' };
```

| Event | Carries |
|---|---|
| `app_start` | App start |
| `transition_ms` | Time from the switch to the first buffered frame, and the URL |
| `rebuffer_start` | A stall began, with a running count |
| `rebuffer_end` | The stall ended, with the count and its duration |
| `playback_failure` | URL, URL index, attempt, retry count, phase, reason |
| `video_skipped` | Every URL failed, with the consecutive-failure streak |
| `relay_started` | The relay service had to be started, and how long it took |
| `relay_unavailable` | The relay service never answered, so direct URLs are used |
| `category_empty` | The chosen category matched nothing, so the whole catalog was used |
| `storage_probe` | Storage backend probe |
| `storage_probe_file` | File storage probe |
| `storage_restored` | Storage restored |
| `storage_restore_skipped` | Restore skipped |
| `storage_write_error` | Storage write error |

## How playback recovers

Apple's CDN drops connections under load, so nothing here assumes a URL works.

1. The URL is retried twice, after 1s and then 3s.
2. When the retries are spent, the next URL is tried: the LAN server if one is configured, then the relay if it is running, then http, then https.
3. When every URL is spent the video is skipped. That skip delay starts at 2s and doubles per consecutive failure up to 60s.
4. The first video that buffers clears the streak.

A 20-second watchdog covers the three ways a stream can stop without reporting an error: a prepare callback that never arrives, initial buffering that never completes, and a stall mid-video. A stalled stream goes back into the retry sequence. A video the viewer paused never trips it; the watchdog re-arms and keeps waiting until playback resumes.

The loading indicator only appears on a cold start, because after the first video the preload thumbnail covers each transition. It comes back when a failure streak means nothing is playing.

## The relay

Apple answers every http request for an aerial with a redirect to https, and signs that host with its own CA. TVs do not trust it, so AVPlay refuses the stream with `InvalidAccessError`. `service/relay.js` is a Tizen web service packaged with the app. It listens on `127.0.0.1:18643`, fetches the video, checks the certificate against Apple's public roots, and passes the bytes on. It serves only Apple's aerial paths.

It also moves each movie's index to the front. Apple's files end with it (`moov` after `mdat`), and Tizen 5.0 reads a stream from start to end, so without this the TV downloads hundreds of megabytes before the first frame. The relay reads the index once, shifts its chunk offsets by its own length and answers ranges over that layout. A file it does not understand passes through unchanged.

A prepared video is not read until the current one ends, and Apple drops the connection within minutes. The relay then continues from the same byte as soon as the player reads again. Without that, Tizen 5.0 froze partway through the next video.

`js/relay.js` probes the service before each video and starts it when it does not answer, because the TV may stop it at any time. If it has not answered after 12 seconds, the app uses the direct URLs until it is reopened.

The service runs on the TV's own Node, which is 4.4.3 on Tizen 5.0, so it is ES5 with no `Buffer.from`.

## Storage

Three backends are probed at boot, in this order:

| Backend | Where it lives |
|---|---|
| `tizen.preference` | Tizen's own preference store |
| wgt-private file | A file private to the app |
| `localStorage` | Browser storage |

Settings and the last video played are persisted. The debug board reports which backend actually survived a reboot, which is the only honest way to know: `localStorage` alone is unreliable on this TV, because Chromium commits lazily and a write just before exit can be lost.

## Code layout

The scripts are plain globals loaded in a fixed order.

| File | Responsibility |
|---|---|
| `js/local-config.js` | Untracked deployment values: LAN server, telemetry credentials |
| `js/storage.js` | The three backends and the ordered writes behind them |
| `js/telemetry.js` | Event reporting, silent and network-free unless configured |
| `js/catalog.js` | Generated `var CATALOG` |
| `js/settings.js` | Defaults, the menu model, persistence with range clamping |
| `js/relay.js` | Finding and starting the relay service |
| `service/relay.js` | The relay service: Apple's certificate, and the movie index moved first |
| `js/player.js` | Playlist and AVPlay lifecycle, preload, info overlay, retries, watchdog |
| `js/menu.js` | Settings menu and the LAN server connection test |
| `js/debug.js` | The on-screen board and the boot-time backend probe |
| `js/main.js` | Remote keys, app lifecycle, start-up |

`js/catalog.js`, `js/h264map.js` and `preload/*.webp` are generated. See [CONTRIBUTING.md](CONTRIBUTING.md) before editing them.

## Dependencies

The app has no runtime dependencies: it is plain scripts loaded by the TV. Development uses `fast-check` and `c8`, installed from `package-lock.json` with `npm ci --ignore-scripts`. CI tools are installed from hash-pinned requirements in `.github/requirements/` and every GitHub Action is pinned to a commit SHA. A dependency is added only when a few lines cannot do the job, it must be MIT, Apache-2.0, BSD or a similar open licence, and Dependabot proposes updates weekly into `develop`, where patch and minor ones merge after CI passes. Design and interfaces are described in [docs/design.md](docs/design.md) and the threat model in [docs/security-assessment.md](docs/security-assessment.md).

## Tests

Node only. No framework, no network, no TV.

```bash
bash test/run-all.sh
```

| Suite | Covers |
|---|---|
| `test/player.test.js` | Stale-work cancellation, the retry ladder, the watchdog, category restarts, settings clamping and persistence |
| `test/catalog-sync.test.sh` | Missing thumbnails, thumbnails no catalog entry claims, stray `.jpg` files, URL uniqueness and scheme, h264 map consistency including orphan keys |

The player suite loads the real scripts into a `vm` context with stubbed Samsung APIs and a virtual clock. `advance(ms)` fires whatever is due, in due order, so a test states the delay it is waiting for - a fade, the watchdog, a retry - instead of counting how many timers happen to exist. Adding a `setTimeout` somewhere in the player no longer breaks unrelated tests.

Write tests that fail when the behaviour is deleted, and prove it: remove the implementation line your test covers, run the suite, confirm it goes red, put the line back.

## Real video on the public demo

GitHub Pages is https and Apple's videos are http, so the published demo shows stills. `worker/index.mjs` is a Cloudflare Worker that re-serves Apple's video over https, with Range support so seeking works. It only answers GET, HEAD and OPTIONS, only for `/Videos/*.mov|mp4` and `/Aerials/2x/Videos/*.mov|mp4`, and only when the request comes from the demo's origin, so it cannot be used as an open proxy.

```bash
cd worker
npx wrangler login
npx wrangler deploy
```

Then put the Worker's address in `demo/config.js` as `DEMO_PROXY`, for example `var DEMO_PROXY = 'https://aerial-proxy.<account>.workers.dev';`, and ship it like any other change. While `DEMO_PROXY` is empty the demo keeps showing stills.
