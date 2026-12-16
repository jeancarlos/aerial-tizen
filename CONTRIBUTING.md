# Contributing

Thanks for wanting to help. This is a small app with unusual constraints, and most of them come from the device it runs on.

## The constraints, and why they exist

**No build step, no dependencies, no module system.** The app is loaded as plain scripts sharing globals. Adding a bundler would mean a contributor needs a toolchain to change a line of CSS, and the package that reaches the TV would stop matching the files in the repo.

**ES5-era syntax only.** Tizen 5.0 runs Chromium 63, and its services run on Node 4. No arrow functions, `let`/`const`, template literals, spread, classes or `async`/`await` in `js/` or `service/`. `demo/` is desktop-only and may use anything.

**CSS that Chromium 63 understands.** `inset` and flexbox `gap` are both too new and will silently do nothing on the TV - a mistake that already shipped once and made the fade overlay zero-sized.

**Less code wins.** A patch that deletes something and keeps the behaviour is better than one that adds an abstraction for a single case.

## Getting set up

You do not need a TV to contribute. [DEVELOPMENT.md](DEVELOPMENT.md) covers the simulator, the debug board, telemetry and how the player recovers from failures.

```bash
git clone <your fork>
cd aerial-tizen
./test/run-all.sh          # both suites, no network, no TV
bash demo/build.sh site && python3 -m http.server -d site 8080
# open http://localhost:8080/
```

The mocks in `demo/avplay.js` and `demo/boot.js` stand in for Samsung's `webapis.avplay` and `tizen` objects and plays the 1080p H264 variants of the same videos, so the whole UI, the menu, the transitions and the failure paths are exercisable in a desktop browser.

## What is generated and what is hand-written

Do not hand-edit these; a regeneration overwrites them:

- `js/catalog.js` - the video list
- `js/h264map.js` - the browser-playable URL per video, used only by the simulator
- `preload/*.webp` - one thumbnail per video, extracted from its own first seconds

They come from a separate generator that verifies every link against Apple's CDN and refuses to list a video that does not play. If you want to add or remove videos, open an issue describing what changed upstream rather than editing the list - a hand-edit will be reverted by the next regeneration, and the invariants in `test/catalog-sync.test.sh` will usually catch it first.

## Tests

Both suites must be green:

```bash
./test/run-all.sh
npm ci && npm run coverage
```

`npm run coverage` runs the same suites under c8 and fails below 90% of statements, branches, functions and lines in `js/`. The catalog and the other data files are checked by `test/catalog-sync.test.sh` and left out of the measure.

`test/player.test.js` is a hand-rolled harness: it loads the real player scripts into a VM context with stubbed Samsung APIs and a virtual clock, so timers, retries and the watchdog are deterministic. `advance(ms)` fires whatever is due by then, in due order, so a test names the delay it is waiting for rather than counting timers, and a new `setTimeout` in the player does not disturb unrelated tests.

**Write tests that would fail if the behaviour were deleted.** Prove it before you push: delete the implementation line your test covers, run that single test, confirm it goes red, restore the line. Two tests in this repo's history passed against deleted logic, which is worse than having no test, because it buys false confidence.

Things worth a test: anything touching the token that cancels stale playback, the retry ladder, the watchdog, playlist order, or settings persistence. Those are where the bugs have been.

## Deploying to a real TV

See the README. In short: enable developer mode, point it at your PC's address, and deploy with the Docker one-liner or `./setup.sh && ./deploy.sh`. The TV accepts the Tizen public distributor certificate; no Samsung developer account is needed.

Keep your author certificate somewhere safe. If you lose it, the next install fails with `Author certificate not match` and you have to uninstall first, which wipes the app's stored settings.

Never commit `js/local-config.js`. It holds your LAN address and, if you use telemetry, a client token. It is gitignored; `js/local-config.example.js` shows the shape.

## Pull requests

- One concern per PR, with a description of what you observed, not only what you changed.
- Say whether you tested on hardware or only in the simulator. Both are acceptable; knowing which matters, because the simulator cannot reproduce AVPlay's stalls, and hardware cannot be reproduced by reviewers.
- Include the test that would have caught the bug you fixed.
- No AI-generated prose in documentation without saying so.

## Coding standard

The app is plain ES5 loaded as scripts, because older Tizen WebKit builds cannot parse anything newer: `var`, function declarations, no arrow functions, no modules. Two-space indent, single quotes, semicolons, see `.editorconfig`. `npm run lint` (ESLint with `eslint.config.js`) enforces the rules a tool can check and CI fails a pull request that does not pass it. Test files use current Node syntax.

## Code review

Every change reaches `develop` through a pull request, and `main` receives only what `develop` holds, through a release PR that needs the code owner's approval. The reviewer checks that the change is one concern, that it keeps the constraints above, that a test fails without it, and that CI is green. A change is accepted when those hold and the reviewer has no open question. Reviewers are named in `.github/CODEOWNERS`.

## Releases

A release tag publishes the `CHANGELOG.md` section of that version, plus the upgrade impact, as the release notes (`tools/release-notes.sh`), and the release job fails when the section is missing. Before tagging `vX.Y.Z`, rename `Unreleased` to `X.Y.Z - date` and keep every line written for people who install the app, not as a commit title.

## Sign your commits

Every commit needs a `Signed-off-by: Your Name <you@example.com>` line, which you add with `git commit -s`. It states the [Developer Certificate of Origin](https://developercertificate.org/): you wrote the change or have the right to submit it under the project's MIT licence. The `dco` check fails a pull request that has an unsigned commit.

## Reporting a video that does not play

Useful reports name the video and the failure. Both are on the on-screen debug board:

```bash
0    # on the remote, with developer mode on
```

The board is the only sink on a retail TV: the restricted sdb shell returns no console output, so `sdb dlog` will not show you anything. Look for `playback_failure` and `video_skipped`, which carry the URL and the reason. Include your TV model and firmware year. "Some videos do not open" without the URLs cannot be acted on: the catalog is codec-uniform, so a failure is almost always the CDN or that specific file, not the decoder.
