# @fxm/mobile

The FXM Android app: the web app (`apps/web`) in a [Capacitor](https://capacitorjs.com) 8 WebView. Stage 6.1 built the shell and its repo-local toolchain, stage 6.2 its native networking ([`android/fxm-http`](android/fxm-http/README.md)), stage 6.3 its native player ([`android/fxm-player`](android/fxm-player/README.md)): Media3 in a foreground service, with the media notification and lock-screen controls, and stage 6.4 its downloads and the device's music ([`android/fxm-downloads`](android/fxm-downloads/README.md)): downloads in the app's own storage that keep going in the background, a copy in Music/FXM, and the songs MediaStore knows in local files. Stage 6.5 added its Spotify login ([`android/fxm-spotify`](android/fxm-spotify/README.md)). Stage 6.6 releases it: signed APKs on GitHub Releases ([RELEASING.md](RELEASING.md)), with an in-app update check and an [install guide](INSTALL.md) for users.

## Build it

```sh
make android-setup   # once: JDK and Android SDK in .tools/
make apk             # apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
make android-test    # the native unit tests (JVM, offline, no device)
make apk-release     # the release APKs, signed with a throwaway key: a dry run (RELEASING.md)
make apk-sign-test   # the release signing's tests, offline, with a throwaway key
```

Installing it on a phone, disk usage, licenses and cleanup are covered in [DEVELOPMENT.md](../../docs/DEVELOPMENT.md#android-app). `make test` runs this package's TypeScript tests, which only read files and need no Android tools.

## Layout

```
capacitor.config.ts   app id, the web build to wrap, plugin settings (`cap sync` copies it into android/)
android/              the native project from `cap add android`, committed; build output is gitignored
  app/src/main/       AndroidManifest.xml, MainActivity, res/ (theme, icons, backup rules),
                      java/.../evaluator/ (the isolated evaluator's WebView, stage 1.11)
  app/libraries.gradle  fxmLibraryReport: the release APK's Android libraries and their licences
  fxm-http/           FXM's native HTTP: the shared OkHttp client and the FxmHttp plugin (6.2)
  fxm-player/         FXM's native player: Media3 in a foreground service and the FxmPlayer plugin (6.3)
  fxm-downloads/      downloads in app storage, their dataSync service and Music/FXM copies (FxmDownloads),
                      and the device's music from MediaStore (FxmDeviceMusic) (6.4)
  fxm-spotify/        FXM's Spotify login: its login window and the FxmSpotifyLogin plugin (6.5)
  variables.gradle    SDK levels and AndroidX versions from Capacitor's template, plus OkHttp's and Media3's
scripts/
  build-apk.sh        make apk
  release-apk.sh      the release workflow and make apk-release: build, then sign and check, the release APKs
  notices.ts          the release APKs' third-party notices: the Android libraries and make dist's notices
  write-notices.ts    writes them for release-apk.sh build, or fails on a library FXM may not ship
  test-native.sh      make android-test: the JVM tests of fxm-http, fxm-player, fxm-downloads and fxm-spotify
  test-release.sh     make apk-sign-test: the keystore script and the release signing, offline
  native-tables.ts    writes fxm-http's PlatformTables.kt and fxm-spotify's LoginTables.kt from
                      @fxm/platform (host table, bridge codes, the token parameters' allow-list)
  icons.ts            the launcher, splash and notification icons, drawn from the FXM mark
  generate-icons.ts   writes them into the app's and fxm-player's res folders (`pnpm icons`)
  png.ts              a minimal PNG encoder and decoder
*.test.ts             checks of the config and the native project
release-certificate.txt  the SHA-256 of the certificate that signs the release APKs, pinned
INSTALL.md            installing FXM on a phone, for users
RELEASING.md          the release APKs, the signing key, developer verification and F-Droid
```

Run Capacitor commands through the package script. It sets `CI=1`, so the CLI stays non-interactive and sends no telemetry. It also turns on Node's type stripping, which the CLI needs to load `capacitor.config.ts` with TypeScript 7 and which Node 22 enables by default only from 22.18:

```sh
scripts/run.sh pnpm --filter @fxm/mobile cap sync android
```

## How it works

- **Web app.** `build:mobile` in `apps/web` builds the app with base `/` into `apps/web/dist-mobile`, and `cap sync` copies it into the APK. The WebView serves it from `https://localhost/`, so the router's basename, which follows `import.meta.env.BASE_URL`, is `/` instead of the web's `/app/`. Native requests never send that origin to a service: the plugin refuses any `Origin` a host may not receive.
- **Networking.** The web app's `fetch` for providers is `FxmHttp`, FXM's own OkHttp plugin in [`android/fxm-http`](android/fxm-http/README.md): `@fxm/platform` picks it up by itself on Android (`createAndroidHttp`), and the app then reaches YouTube, googlevideo, Spotify and Last.fm like the web app with FXM Connect (`youtube: 'full'`). The plugin's client keeps no cookies at all, applies FXM's host and header rules in native code, sends a reduced Chrome `User-Agent` instead of the WebView's, and only contacts hosts outside FXM's table after the user approved them in a system dialog. Capacitor's global `CapacitorHttp` patch stays **disabled**: it drops the Cookie, Origin and Referer headers, corrupts binary bodies and, like `CapacitorHttp.request`, sends the WebView's cookies. Because the bridge registers the `CapacitorHttp` plugin whatever the config says, `MainActivity` replaces it with `DisabledCapacitorHttp`, which refuses every call. Bridge logging is off (`loggingBehavior: 'none'`), because Capacitor would log response bodies and tokens to logcat; debug the WebView with `chrome://inspect`.
- **Playback.** The web app's player plays through `FxmPlayer`, FXM's Media3 player in [`android/fxm-player`](android/fxm-player/README.md), with `NativeEngine` from `@fxm/player` as its engine: `apps/web/src/features/now-playing/playback.ts` picks it wherever the bridge has the plugin, connects it before it puts back the saved queue (so a page recreated while Media3 played on keeps Media3's queue, as [the engine's README](../../packages/player/src/native/README.md#using-it) asks), and falls back to the WebView's `<audio>` elements when it can't attach: when Media3's service can't be bound, the engine's `connect` rejects and the same player moves to the direct audio engine (`android-engine.ts` there), with the stream lifecycle on the WebView's network events. Media3 runs in a `mediaPlayback` foreground service, which keeps the app running with the screen off, shows the media notification and lock-screen controls, and holds a queue of resolved items, so tracks change without waiting for JavaScript. Its audio and artwork go through fxm-http's OkHttp client; offline copies and the device's music it reads from the device. When the WebView's renderer dies, the plugin keeps the app alive, Media3 plays on, and the activity is recreated so the web app picks up where Media3 is. An opt-in floating rider widget (`FloatingWidgetController`) can float over maps with glove-friendly Previous, Play/Pause and Next controls in both portrait and landscape modes.
- **Downloads and the device's music** ([`android/fxm-downloads`](android/fxm-downloads/README.md)). The web app's download manager writes to the app's own storage through `FxmDownloads`, and while its queue has work a `dataSync` foreground service keeps the app running, with a progress notification; a finished download can be saved to Music/FXM. `FxmDeviceMusic` lists the songs MediaStore knows for local files, after the user allowed it from "Music on this device", never before.
- **What the page may read from the device.** Capacitor's local server serves the page any file the app can read (`/_capacitor_file_…`) and any content URI (`/_capacitor_content_…`); with the music permission that would include the user's photos, videos and recordings. `MainActivity` therefore replaces Capacitor's WebView client, before the page runs any script, with fxm-downloads' `DeviceFileFilter`, which answers 404 for every device file but the app's downloads and MediaStore's songs, the same list the native player plays from ([`DeviceFiles`](android/fxm-downloads/README.md#what-the-page-may-read)); service workers' requests get the same rule. The page has no Content Security Policy yet, so a script in it could still send what it can read elsewhere: that is left to a later stage.
- **Spotify login** (stage 6.5). Settings → Spotify account opens FXM's own login window, [`android/fxm-spotify`](android/fxm-spotify/README.md): Spotify's login page in a WebView with a WebView profile of its own, so Spotify's cookies never share the app WebView's store, which any script of the page could read through Capacitor's `CapacitorCookies` plugin. Once Spotify sets its `sp_dc` login cookie there, native code keeps it, sealed with an Android Keystore key, in the app's no-backup storage, and sends it only on the token call to `open.spotify.com/api/token`, through fxm-http's client with a cookie jar of its own; JavaScript gets Spotify's answer, never the cookie or the password. `createPlatform` picks up the `FxmSpotifyLogin` plugin by itself (`androidSpotifyLoginIfAvailable`), so `capabilities.spotify` is `account` and stage 3.5's account sync works as on the web. Google and Facebook refuse sign-ins in embedded WebViews, and the login screen says so. The window wipes its profile whenever it closes, and Disconnect logs out: it deletes the kept login, and says when it couldn't.
- **System bars and splash.** The app uses the web app's dark theme: `backgroundColor` and the window background are `#0b0b0f`, and the status and navigation bars are dark with light icons (`SystemBars.style: 'DARK'`). Android 15 and later draw the app edge to edge. Then `SystemBars.insetsHandling: 'native'` passes the insets to the page on WebView 140 and later, where the page's `viewport-fit=cover` and `env(safe-area-inset-*)` keep content clear of the bars. On older WebViews it pads the WebView instead. The splash screen shows the FXM mark on the same background: Android 12's splash API, through `core-splashscreen` on older versions.
- **Known gap: the light theme.** The bar icons stay light when you pick the web app's light theme, or its system theme on a phone in light mode. Where the page draws behind the bars (WebView 140 and later), the clock and battery are then hard to read over the light top bar. Following the theme needs a script in the WebView that watches `<meta name="theme-color">` and calls `SystemBars.setStyle`. It must do so only while the page draws behind the bars: where Capacitor pads the WebView, the bars show the dark window background, so light icons stay right there. That script is left to a later stage that injects code into the WebView and can test it on devices.
- **The isolated evaluator** (stage 1.11, `java/.../evaluator/EvaluatorPlugin.java`, registered in `MainActivity`). The `FxmEvaluator` plugin creates a separate WebView that is never attached to the screen and loads `apps/web/sandbox/eval.html`, handed in by the web app, with `https://www.youtube.com/` as its base URL and network loads blocked; the document's own `<meta>` policy allows no connections either. YouTube's player script and BotGuard run there, never in the app's page ([packages/platform/src/evaluator/README.md](../../packages/platform/src/evaluator/README.md)). What keeps it apart:
  - **Only its document.** The plugin loads only the document the app was built with: `EvaluatorDocument.java` pins its SHA-256 (`pnpm --filter @fxm/platform build:evaluator` writes it). The WebView refuses every navigation and every new window, and has no JavaScript interface: the web app reads the document through the plugin's `eval` (`evaluateJavascript`).
  - **A profile of its own.** It runs in the WebView profile `fxm-evaluator` (androidx.webkit's multi-profile support, `androidx.webkit` in `app/build.gradle` at Capacitor's version), whose cookies and storage are cleared when it opens and closes. Its scripts never see a cookie of the app's other WebViews, such as a Google sign-in, and keep nothing across launches. On a WebView without profiles the evaluator doesn't open, and its rungs aren't tried.
  - **One renderer for every WebView.** If the renderer dies (a script that runs out of memory, or the system), the plugin destroys the evaluator's WebView and tells Android it handled that, and the app's own WebView is left to the FxmPlayer plugin (stage 6.3), which keeps the app alive and recreates the activity, spacing out restarts in the background; and a mailbox read that hangs for 15 s, which only a script holding the renderer causes, ends the renderer where the WebView allows it.
  - **Still to check on a device**: the profile, the blocked navigations, the app coming back after the evaluator's renderer dies, and the renderer's end.
- **Backups.** `android:allowBackup="false"` plus `res/xml/data_extraction_rules.xml` keep app data out of cloud backups and device-to-device transfers, because the app holds sign-in sessions: the Spotify login (stage 6.5), which also lives in the no-backup folder.
- **Versions.** Capacitor's defaults: minSdk 24 (Android 7), compileSdk and targetSdk 36, Android Gradle plugin 8.13 and Gradle 8.14.3. `versionName` comes from this package's `version`, and `versionCode` from it too: major × 1,000,000 + minor × 1,000 + patch, so every release can update the one before ([RELEASING.md](RELEASING.md#version-codes)).
- **Release builds.** The release workflow builds an APK for arm64-v8a phones and a universal one (`-PfxmReleaseApks`), unsigned, in one job, and signs them with apksigner in another, which runs no npm package or Gradle plugin: FXM's key reaches only that job, never Gradle, its plugins or the npm packages. The build refuses to run while a signing variable is set, and FXM's key is never put into a shell on a computer that builds, so `make apk-release` signs with a throwaway key it makes for the run. The release certificate must be the one pinned in `release-certificate.txt`. Every release APK carries its third-party notices, the Android libraries' and the web app's, which Settings → About shows, and the build fails on a library whose licence FXM hasn't accepted (`scripts/notices.ts`). The APKs check GitHub for new versions once a day, unless the user turns that off, and only offer the download (`apps/web/src/features/app-update`); F-Droid builds and other builds don't check. [RELEASING.md](RELEASING.md) has the details.

What differs from Capacitor's template:

- the `fxm-http`, `fxm-player`, `fxm-downloads` and `fxm-spotify` modules, whose `FxmHttp`, `FxmPlayer`, `FxmDownloads`, `FxmDeviceMusic` and `FxmSpotifyLogin` plugins and `CapacitorHttp` stub `MainActivity` registers, with Kotlin for them;
- the WebView's client, which `MainActivity` replaces with one that serves no device file but the app's downloads and MediaStore's songs;
- the app id and package;
- the icons, the splash screen and the theme colours;
- the backup rules;
- no Google services plugin, because FXM uses no Firebase;
- `versionName` and `versionCode` from `package.json`;
- ABI splits for the release APKs, which Gradle leaves unsigned, and no dependency report for Google Play in the APK;
- `fxmLibraryReport` (`app/libraries.gradle`), for the release APKs' third-party notices;
- Gradle's smaller `-bin` distribution, checked against its SHA-256;
- Gradle may use only the repo-local JDK;
- the example tests live in the app's package;
- no `app/build/.npmkeep`, so cleaning can delete `app/build`.

## Icons

`scripts/icons.ts` holds the FXM mark in the same 32-unit grid as the web favicon. From it, it draws:

- adaptive launcher icons: vector background, foreground and monochrome layers;
- PNG icons for Android 7, square and round, at five densities;
- the splash icon, kept inside the circle in the middle two thirds that the splash screen shows.

After changing it, run:

```sh
scripts/run.sh pnpm --filter @fxm/mobile icons
```

`scripts/icons.test.ts` fails while the committed resources differ from what the module draws, or when the mark no longer matches the favicon in `apps/web/index.html`.

## Upgrading Capacitor

1. Upgrade all three packages to the same version (pnpm refuses releases younger than 14 days):
   ```sh
   scripts/run.sh pnpm --filter @fxm/mobile add @capacitor/core@^X.Y.Z @capacitor/android@^X.Y.Z
   scripts/run.sh pnpm --filter @fxm/mobile add -D @capacitor/cli@^X.Y.Z
   ```
2. Run `make apk` and commit the regenerated `android/capacitor.settings.gradle`, which points into pnpm's store by version, and `android/app/capacitor.build.gradle`. Without the Android tools, `scripts/run.sh pnpm --filter @fxm/mobile cap update android` regenerates them too. `make test` fails until they are regenerated, and the Android workflow until they are committed.
3. For a new major version, follow Capacitor's upgrade guide. Compare `android/` with the template in `node_modules/@capacitor/cli/assets/android-template.tar.gz`, and move `SDK_PLATFORM` and `SDK_BUILD_TOOLS` in `scripts/android-setup.sh` along with the new SDK levels. A test fails while the platform differs.

## Checks on a device

The native player's checks (stage 6.3's "done when": 30 minutes with the screen off, a killed renderer, a queue that runs out) are in [its README](android/fxm-player/README.md#checks-on-a-device), those of downloads and the device's music (stage 6.4) in [fxm-downloads'](android/fxm-downloads/README.md#checks-on-a-device), and the Spotify login's (stage 6.5: logging in with each method, the cookie kept apart, logout) in [fxm-spotify's](android/fxm-spotify/README.md#checks-on-a-device).

The unit tests cover the native side on the JVM and the TypeScript side with fakes. What only a device or an emulator can show for the native HTTP, for the owner to check (stage 6.2's "done when" needs the first three):

1. **A YouTube Music search.** Needs the YouTube provider (1.3) and a search screen wired to `createPlatform` (2.4). In the app: search for a song; results appear.
2. **A VISIONOS resolve that passes the end-of-file probe.** Needs the stream resolver (1.4). Play a YouTube Music song: the resolver's ranged `GET` of the last 64 KB of the VISIONOS URL returns 206 through the plugin (`fullLength: 'verified'`).
3. **A Spotify search.** Needs the Spotify provider (1.5). With Spotify on in Settings, search; Spotify results appear, which shows the token call and pathfinder accept the WebView's `User-Agent`. If pathfinder answers `403 Client/request not allowed`, set a desktop browser agent as `plugins.FxmHttp.userAgent` in `capacitor.config.ts`.
4. **Cookie isolation on Android itself.** In the console described below, put a cookie into the WebView's jar with `await Capacitor.Plugins.CapacitorCookies.setCookie({ url: 'https://httpbin.org', key: 'webview', value: 'secret' })`, approve the echo service with `await Capacitor.Plugins.FxmHttp.approveHosts({ hosts: ['httpbin.org'] })` (tap "Allow"), then fetch `https://httpbin.org/headers` through the plugin as in the example: the echoed headers have no `Cookie`, and the `User-Agent` is the reduced Chrome one (`Linux; Android 10; K`, no `Build/` and no `; wv`). `await Capacitor.Plugins.CapacitorHttp.request({ url: 'https://httpbin.org/headers' })` rejects with `UNAVAILABLE` ("CapacitorHttp is disabled in FXM; use FxmHttp"): Capacitor's own plugin, which would have sent `webview=secret`, is replaced. Revoke the host afterwards (`revokeHosts`).
5. **The approval dialog.** Add an Invidious instance in Settings (when a stage adds that setting) or call `approveHosts` from the console: the system dialog appears; "Don't allow" refuses the host, "Allow" lets its requests through. Through the app, a host refused once is not asked about again until Settings asks. `approveHosts({ hosts: ['www.last.fm'] })` rejects with `BAD_REQUEST` and shows no dialog.
6. **Large and binary bodies.** A download or a long playlist page arrives intact, and aborting it (leaving the page) stops the transfer.
7. **A new activity.** Turn on *Developer options → Don't keep activities*, leave the app and come back, then search again: requests still work, through the same client, which keeps only the application context.

To try the plugin before those stages land, open `chrome://inspect` on a computer with the phone connected over USB, inspect the app's WebView and run in its console:

```js
const head = await Capacitor.Plugins.FxmHttp.request({
  id: 'try-1',
  url: 'https://music.youtube.com/sw.js_data',
  method: 'GET',
  headers: { origin: '' },
})
const chunk = await Capacitor.Plugins.FxmHttp.read({ id: 'try-1' })
console.log(head.status, atob(chunk.data).slice(0, 80))
await Capacitor.Plugins.FxmHttp.abort({ id: 'try-1' })
```
