# appium-apksim-driver

An experimental Appium 4 driver for Android CLI APK simulator instances.
The driver connects to the simulator's local Unix socket.
The socket protocol is undocumented.

## Documentation

- [Design principles](docs/design-principles.md) explain how to keep tests portable, preserve app state and evaluate performance changes.
- [Architecture](docs/architecture.md) includes a [module responsibility guide](docs/architecture.md#module-responsibilities), session ownership and command flow.
- [UiAutomator2 compatibility](docs/compatibility.md) lists shared capabilities, verified behavior and limitations.
- [Native compatibility and sustained workloads](docs/workloads.md) covers Fossify, session cleanup and parallel tests.
- [Benchmark comparisons](docs/comparisons.md) cover screenshot and XPath latency, including measurement limits.
- [Android CLI comparison](docs/android-cli.md) covers agent input size and UiAutomator2 session conflicts.

## Requirements

- **Host for ApkSim** — Linux x64 or macOS arm64 (Apple silicon). On macOS,
  use a native arm64 Node.js installation. Check with `node -p "process.platform + ' ' + process.arch"`.
  It should print `darwin arm64`.
- **Runtime** — Appium 4.1.0 or later in the 4.x series and Node.js
  22.22.2+ (22.x), 24.15+ (24.x) or 26+. CI uses Node.js 24.
- **Simulator** — [Android CLI](https://developer.android.com/tools/agents/android-cli/download)
  with the experimental ApkSim command. CI pins Android CLI 1.1.17205650.
  Check the installed command with
  `ANDROID_CLI_APKSIM=1 android --no-metrics apksim -- version`.

On Windows, run Node.js, Appium and Android CLI together inside an x64 Linux
distribution under WSL 2. Keep the simulator's home directory on the Linux
filesystem. Native Windows can build, test and register the driver.
Managed launches there raise `ApkSimEnvironmentError` before CLI discovery.

## Test environments

[GitHub Actions](.github/workflows/test.yml) runs these checks on pushes and pull requests.

| Host | Coverage |
| --- | --- |
| macOS 15 arm64 | ApkSim on Appium 4.1.0, driver tests, Ruby Compose and WebView, hybrid and instrumentation checks |
| Ubuntu 24.04 x64 | Same ApkSim coverage as macOS |
| Ubuntu 24.04 x64 with Android Emulator API 35 | UiAutomator2 7.0.0 on Appium 3.4.2, shared Ruby Compose and WebView tests |
| Windows Server 2025 x64 with WSL 2 | Ubuntu 24.04 x64, ApkSim on Appium 4, driver tests, shared Ruby Compose and WebView tests, hybrid and instrumentation checks |
| Windows Server 2025 x64 | Native TypeScript build, unit tests, unsupported-host error and local driver registration. Unix socket and launcher integration tests are skipped. |

CI builds the test APKs once on Ubuntu and shares them across all four
Android jobs. The WSL job checks the Linux kernel version and runs Node.js,
Ruby, Appium and the Android CLI inside the distribution.

Local performance measurements used Ubuntu 24.04 x64 under WSL 2.
The [benchmark results](docs/comparisons.md) apply to that environment.

## Install and run

Use the same OS user and HOME for the Android CLI and Appium. Use trusted APKs
because apksim executes app code on the host. Bind Appium to loopback.

With Appium 4 available on PATH, install the driver and its npm dependencies:

```sh
npm ci
npm test
export APPIUM_HOME="$HOME/.appium-apksim"
appium driver install --source=local "$PWD"
appium driver list --installed
```

Launch the app in one terminal. Keep it running throughout the session.

```sh
ANDROID_CLI_APKSIM=1 android --no-metrics apksim -- "$PWD/example.apk" --instance demo --headless --timeout 600
```

Start Appium in a second terminal with the same APPIUM_HOME as installation.

```sh
APPIUM_HOME="$HOME/.appium-apksim" appium --address 127.0.0.1 --use-drivers apksim
```

Use these capabilities in a W3C client or Appium Inspector.

```json
{
  "platformName": "Android",
  "appium:automationName": "ApkSim",
  "appium:apksimInstance": "demo"
}
```

Session creation checks `~/.apksim/run/demo/control.sock` with a ping.
Session deletion releases element references and leaves the app running.
The caller owns startup and shutdown. ADB and an instrumentation APK are unnecessary.
On this CLI build an instrumentation launch did not expose the same socket.

## Managed sessions

To start and stop a trusted test APK with the session, enable launch explicitly.
The simulator runs APK code on the Appium host. Restrict access to trusted
clients and use a dedicated instance. The executable comes from `ANDROID_CLI`
on the server or `android` on PATH.

```sh
appium --address 127.0.0.1 --use-drivers apksim --allow-insecure apksim:apksim_launch
```

```json
{
  "platformName": "Android",
  "appium:automationName": "ApkSim",
  "appium:apksimInstance": "demo",
  "appium:app": "/absolute/path/to/demo.apk",
  "appium:noReset": true
}
```

Replace `appium:app` with `appium:appPackage` to launch a previously installed
package by name. Omit both to attach to a running instance. A managed session
always closes its process on deletion. Choose the data lifetime separately.

| Managed launch | Data visible to the session |
| --- | --- |
| `appium:noReset` omitted or true | The named instance retains data between sessions. |
| `appium:noReset: false` | A temporary instance starts clean from the supplied or previously installed standalone APK. |
| `appium:fullReset: true` | A temporary instance installs the supplied standalone APK. Requires `appium:app`. Omit noReset or set it to false. |

Deleting a clean session discards its temporary instance. Unlike a UiAutomator2
reset, this leaves the original installation and its data intact. A later
noReset session can still see the old data. Use noReset for installed split APKs.

## TypeScript, Ruby and device commands

The implementation and unit tests use strict TypeScript. Run `npm test` to
rebuild the driver and run the unit tests after editing.

### Build the Compose fixture on macOS or Linux

To reproduce the ApkSim CI test locally, use JDK 21, Gradle 9.9.1, Ruby 3.3
and the Android SDK command-line tools. Set `ANDROID_HOME` to the SDK
directory. From the repository root, create the fixture's debug key once
and build the APK.

```sh
sdkmanager "platforms;android-35" "platforms;android-37.0" "build-tools;36.0.0"
mkdir -p .lab/build
if [ ! -f .lab/build/test.keys ]; then
  keytool -genkeypair -keystore .lab/build/test.keys -storepass android -keypass android \
    -alias debug -keyalg RSA -dname CN=Test -validity 30
fi
gradle -p test/fixtures/compose assembleDebug
```

Start the [managed Appium server](#managed-sessions) using the same
`APPIUM_HOME` as the driver installation. Run the Ruby example below
from a separate terminal.

### Run the same Ruby test on both drivers

[examples/compose.rb](examples/compose.rb) uses `appium_lib_core` with one
test body. It checks the foreground activity and package, element state,
page source, a W3C swipe, Japanese input, an XPath lookup and clearing text.
Set `APKSIM_APP` to the absolute path of the Compose APK **on the Appium
server**. Both runs reset the fixture's data.

```sh
gem install appium_lib_core -v 14.5.1 --no-document
export APKSIM_APP="$PWD/test/fixtures/compose/build/outputs/apk/debug/compose-check-debug.apk"

# Managed ApkSim session
ruby examples/compose.rb

# UiAutomator2 on an Android device or emulator
AUTOMATION_NAME=UiAutomator2 ANDROID_SERIAL=emulator-5554 ruby examples/compose.rb
```

Use `APPIUM_URL` to select a different server when needed (default
`http://127.0.0.1:4723`). Only the capabilities depend on the driver.
UiAutomator2 disables ID autocompletion for literal Compose tags.
Both runs should print `Sent: Hello 日本語` and exit successfully.
[CI](.github/workflows/test.yml) runs this file on every push and pull request
with ApkSim on Appium 4.1.0 and UiAutomator2 7.0.0 on Appium 3.4.2
using an API 35 Android Emulator.

### Screen recording

Install FFmpeg with libx264 on the Appium host for headless ApkSim recording.
With the same Compose APK and environment as above, run
`ruby examples/recording.rb` to write `recording.mp4` on either driver.

```ruby
driver.execute_script('mobile: startRecordingScreen', {videoSize: '540x1200', timeLimit: 30})
# Perform actions here.
video = driver.execute_script('mobile: stopRecordingScreen')
File.binwrite('recording.mp4', Base64.strict_decode64(video))
```

ApkSim uses W3C Execute Script with a flat options object and registers no
dedicated recording endpoints. The [Ruby example](examples/recording.rb)
uses `mobile: startMediaProjectionRecording` and `mobile: stopMediaProjectionRecording`
on UiAutomator2 (Android 10+). MediaProjection uses `resolution` and
`maxDurationSec` and may include internal audio.

Headless ApkSim targets 2 fps. For smoother capture set `APKSIM_WINDOW=1`
in the example. See [platform requirements, limitations and timings](docs/architecture.md#screen-recording-options).

### Managed session capabilities

Managed sessions accept the following optional capabilities.

| Capability | Values |
| --- | --- |
| `appium:apksimWindow` | Launch with a window for higher frame rate recording (default false) |
| `appium:appActivity` | Initial activity, such as `.DetailActivity` or its fully qualified class name |
| `appium:appWaitActivity` | Comma-separated activity names with optional wildcards. Defaults to appActivity. |
| `appium:appWaitPackage` | Expected focused package. Defaults to appPackage. |
| `appium:appWaitDuration` | Activity wait in milliseconds after simulator startup (default 20000) |
| `appium:autoLaunch` | Set false to install without starting. Requires appPackage. |
| `appium:apksimProfile` | phone, [phone-bars](docs/compatibility.md#compose-page-source), phone-small, tablet, foldable, tv, wear, auto |
| `appium:apksimNightMode` | true or false |
| `appium:apksimSensorPose` | portrait, reverse-portrait, landscape, reverse-landscape, flat, face-down |

Orientation and window resizing use the simulator display. Resizing requires
both dimensions (1–4096 px) with the window at the origin. Keyboard visibility
reflects the host IME request. Hide sends Escape when requested and verifies
the result. Native Android alerts support text, accept and dismiss using
framework resource IDs. Custom dialogs may need ordinary element commands.
Selenium log endpoints expose up to 500 recent logcat lines per read with
retrieval timestamps. Repeated reads compare overlapping log buffers.

Managed native sessions support `isAppInstalled` and report state 0 for
missing packages. For the session package, state 1 means stopped and 4 means
the control socket is reachable. ApkSim cannot distinguish Android background
states 2 and 3. Use `terminateApp` to stop the app and `activateApp` to open
its launcher after a stop or deferred start. Locate elements again after restarting. Commands that might have
changed the app are never automatically replayed.

## Native ID lookup

ApkSim matches IDs exactly. Use the literal Compose test tag (for example,
`editor`) or the full Android resource ID (for example, `com.example:id/save`).
For shared tests, set `appium:settings[disableIdLocatorAutocompletion]` to
`true` only in the UiAutomator2 capabilities. ApkSim needs no extra setting.

## Sharing a native test with UiAutomator2

[The Compose compatibility test](test/bench/native-compat.mjs) sends the same
WebDriver requests to either backend. Build the Compose fixture, start the
corresponding server and set `APPIUM_URL` if it is not on localhost:4723.
Use a dedicated test device. Both sessions request a clean app start.

For ApkSim, enable managed launch as above and pass the server-side APK path.

```sh
APPIUM_CAPS='{"platformName":"Android","appium:automationName":"ApkSim","appium:app":"/path/to/compose-check-debug.apk","appium:apksimInstance":"compat","appium:noReset":false}' node test/bench/native-compat.mjs
```

For UiAutomator2, replace the serial and APK path with the ones on its host.

```sh
APPIUM_CAPS='{"platformName":"Android","appium:automationName":"UiAutomator2","appium:app":"/path/to/compose-check-debug.apk","appium:udid":"emulator-5582","appium:noReset":false,"appium:settings[disableIdLocatorAutocompletion]":true}' node test/bench/native-compat.mjs
```

The test checks native attributes, activity and package names, Unicode input,
clear, and visible rows after relative and multi-step swipes. It ran on an
API 35 Android Emulator using ADB and UiAutomator2 Driver 7.0.0, and on ApkSim API 37
using the control socket. The XPath benchmarks below use a separate setup
with both backends on ApkSim.
The test uses the list rectangle to accommodate different screen offsets.

- Native `getAttribute` accepts case-insensitive names. `name` reads the text.
  Missing descriptions and hints return the string `"null"`. Unknown names,
  including `packageName` and `index`, return the WebDriver `unknown command`
  error. Use `package` for the package name. The XML still exposes `index`
  and uses the original attribute names and values for XPath.
- `currentActivity` shortens a class in the current package to a leading-dot
  name such as `.activities.MainActivity`. Classes outside the package keep
  their full name.

### App lifecycle checks

Run `node test/bench/lifecycle.mjs` with the same APPIUM_CAPS examples above
in place of `node test/bench/native-compat.mjs`. Use a new ApkSim instance name
and a disposable Android emulator with no fixture data. The UiAutomator2 test
clears and uninstalls the fixture. Add `"appium:forceAppLaunch":true` and
`"appium:shouldTerminateApp":true` to its capabilities so each session starts
a new process even when retaining data.

See [lifecycle compatibility](docs/compatibility.md#launch-and-lifecycle) for expected behavior.

## Native windows

Page source and locators use the focused window by default. Set
`enableMultiWindows` to `true` via Appium settings to include background
windows. Back, active element and element name are supported. The
`mobile: getCurrentPackage` and `mobile: getCurrentActivity` commands infer
the component from the window title when available. Re-query list rows
after scrolling. The driver uses a path and a small set of attributes
including row text to detect recycled views. Identical rows can be ambiguous.

## Experimental WebView support

ApkSim uses a Java bridge for WebView automation. See
[Why the driver uses a Java bridge](docs/architecture.md#why-the-driver-uses-a-java-bridge)
for the ChromeDriver connection tests and the limits of DevTools access.

Use a managed session with `appium:apksimWebView` set to `true`.
Include [ApkSimWebView.java](android/webview/ApkSimWebView.java) **only in the test
build**. Call `io.appium.apksim.ApkSimWebView.attach(view)` on the UI thread
once for a JavaScript-enabled WebView. See [the example activity](test/fixtures/webview/MainActivity.java).
The helper authenticates with a token over a local Unix socket. Linux uses an
abstract socket and macOS uses a randomly named socket under `/tmp`.
It allows Appium to execute scripts in the page. Do not ship it in production.

Poll contexts for `WEBVIEW_<package>` and switch back with `NATIVE_APP`.
Supported operations include HTML source, URL, title, CSS, ID, class, tag and
XPath lookup, DOM click, input and textarea editing, synchronous scripts and
basic element state. The bridge uses JavaScript DOM events. It requires a page
that allows dynamic JavaScript evaluation. One WebView and the top document
are supported. Frames, multiple tabs, async scripts, WebView element screenshots
and unmodified APKs are outside this mode. The native context can still locate
the WebView container without the helper.

With the server above running, build a debug APK using the example activity
as the launcher and run the end-to-end check.

```sh
node test/webview/smoke.mjs /path/to/webview-demo.apk
```

### WebView-only instrumentation for an unchanged APK

For your own application, install a separate Android instrumentation APK signed
with the same test key. The launcher activity must contain a JavaScript-enabled
WebView within 15 seconds. This session controls the first matching WebView.
It has no native socket or native context. Keep using the in-app helper for
hybrid tests. The test manifest must name the target application ID.

With Android SDK Platform 35, Build Tools 36.0.0 and the test signing credentials
in `TEST_KEYSTORE` and `TEST_STORE_PASS`, run the following in Bash. Use a
dedicated instance. The example application ID is `dev.example.webcheck`.
The provider install is necessary on the tested CLI build under instrumentation.

```sh
export ANDROID_CLI_APKSIM=1 DROIDSIM_WEBVIEW=1
runner=$(bash android/webview/build-runner.sh dev.example.webcheck | tail -1)
provider="$HOME/.android/cli/packs/1.1.17205650/apksim/lib/apksim/webview/webview.apk"
for apk in "$APKSIM_APP" "$runner" "$provider"; do
  android --no-metrics apksim -- install --instance web-test "$apk"
done
```

Start the managed server from that environment. Use `appium:apksimInstance`
set to `web-test`, `appium:appPackage` set to the application ID and
`appium:apksimWebViewRunner` set to true. Omit `appium:app` and other launch
options. The example smoke test expects the DOM in [MainActivity.java](test/fixtures/webview/MainActivity.java)
with the helper import and attach call removed.

```sh
APKSIM_WEB_RUNNER=web-test node test/webview/smoke.mjs
```

### Run the shared Ruby WebView test

The four [Android integration jobs](.github/workflows/test.yml) run [examples/webview.rb](examples/webview.rb) with
`appium_lib_core` against the same hybrid fixture. Only the
[capabilities](examples/android.rb) vary. The test enters the WebView,
checks the title and source, finds elements by CSS and XPath, enters
Japanese text, clicks, clears the field and returns to the native context.

Set `APKSIM_APP` to the hybrid APK on the Appium server. The test fixture
enables WebView debugging for UiAutomator2. Use a compatible ChromeDriver
on the server. CI enables `uiautomator2:chromedriver_autodownload` on its
loopback-only Appium server.

```sh
ruby examples/webview.rb
AUTOMATION_NAME=UiAutomator2 ANDROID_SERIAL=emulator-5554 ruby examples/webview.rb
```

### Build the fixture and run WebView tests

After the Ruby test each ApkSim job runs [the Node smoke test](test/webview/smoke.mjs) twice.
The hybrid test switches back to native UI. The instrumentation test uses a
separately signed runner and verifies that only the WebView context is available.
Both check DOM lookups, JavaScript execution, Unicode input and clicks.

Chromium requires host EGL and GLES libraries even in headless mode.
On Ubuntu 24.04 the CI job installs `libegl1`, `libegl-mesa0`, `libgles2`
and `libgl1-mesa-dri` and uses `LIBGL_ALWAYS_SOFTWARE=1`.

To reproduce this from the repository root, use the SDK and test signing
variables above and start the managed Appium server with `DROIDSIM_WEBVIEW=1`.
Set `WEBVIEW_PROVIDER` if your CLI pack stores `webview.apk` elsewhere.

```sh
bash test/webview/run.sh
```

## Appium MCP

With the app and Appium server running as above, start
[Appium MCP](https://github.com/appium/appium-mcp) from an MCP client via
`npx -y appium-mcp@3.1.0`. This was tested over stdio with Node.js 24.24.0.
Use the remote WebDriver mode so the server can select the installed ApkSim driver.
In this example both processes use the same Linux loopback interface.

Call `appium_session_management` with the following arguments. Version 3.1.0
requires `capabilities` to be a JSON string. The platform inside it is Android.

```json
{
  "action": "create",
  "platform": "general",
  "remoteServerUrl": "http://127.0.0.1:4723",
  "capabilities": "{\"platformName\":\"Android\",\"appium:automationName\":\"ApkSim\",\"appium:apksimInstance\":\"demo\"}"
}
```

Try these tool calls on the [Compose fixture](test/fixtures/compose).
Replace each placeholder with the elementId returned by the preceding lookup.

| Tool | Arguments |
| --- | --- |
| `appium_get_page_source` | `{}` |
| `appium_find_element` | `{"strategy":"id","selector":"editor"}` |
| `appium_set_value` | `{"elementUUID":"<editor>","text":"MCP 日本語"}` |
| `appium_find_element` | `{"strategy":"accessibility id","selector":"Send"}` |
| `appium_gesture` | `{"action":"tap","elementUUID":"<submit>"}` |
| `appium_find_element` | `{"strategy":"id","selector":"status"}` |
| `appium_get_text` | `{"elementUUID":"<status>"}` |
| `appium_get_window_size` | `{}` |
| `appium_perform_actions` | Use the swipe payload below on the 1080 × 2400 fixture. |
| `appium_gesture` | `{"action":"scroll","direction":"up"}` |
| `appium_screenshot` | `{}` |
| `appium_session_management` | `{"action":"delete"}` |

Expect `Sent: MCP 日本語` from the status element. For exact scroll coordinates,
pass the actions payload below to `appium_perform_actions`. Screenshots are
saved on the MCP host by default. Only tools backed by implemented driver
commands are supported.

## Commands

- Page source, full and element screenshots, text, attributes, displayed/enabled/selected states, element and window rectangles, and center tap.
- Root and child element lookup by id, accessibility id, class name or XPath. Compose test
  tags work as IDs when the parent enables `testTagsAsResourceId`. Use relative XPath such as `.//android.widget.TextView` inside an element. Both single and multiple element lookup honor the WebDriver implicit timeout.
- WebDriver send keys and clear for enabled EditText nodes, including Compose
  BasicTextField. The driver focuses the field, checks its IME connection and sends
  a JSON-quoted string. Clear uses the reported text length around the cursor.
  Masked editors and active selections may behave differently.
- W3C actions require `NATIVE_APP`. In a WebView, use element commands for clicks and text input.
- Single-finger W3C actions use one touch source and button 0. Start each gesture
  with a viewport or native element move, then press, move or pause as
  needed, and release. While pressed, `origin: "pointer"` adds offsets to the
  previous position. Move and pause durations are limited to 0–5000 ms each.
  The driver does not retain pointer coordinates across gestures.
- Keyboard actions accept one source with complete keyDown/keyUp pairs.
  Printable characters use the simulator's text input. Special keys include
  Backspace, Tab, Enter, Escape, Space, arrows and Delete. Modifier chords
  and holding keys between commands are unsupported.
- Native pinches accept `mobile: pinchOpenGesture` and `mobile: pinchCloseGesture`.
  Supply `percent` in (0, 1] and either `elementId` or `left`, `top`, `width`, `height`.
  Optional `speed` is in pixels per second and defaults to 1000 × display density.
  ApkSim moves two fingers horizontally around the area center. The outer
  radius uses the requested fraction of the available horizontal radius.
  The inner radius is one pixel. Durations over 5000 ms are rejected.
- For a W3C pinch use two distinct touch IDs. Each finger moves to its
  start, presses button 0, moves once for the same duration, then releases.
  Both fingers must stay at the same Y coordinate and move symmetrically
  about a fixed integer center without meeting or crossing. See the
  [shared Ruby example](examples/compose.rb) and [multi-touch limits](docs/compatibility.md#pinch-gestures).

For example, send this payload to `POST /session/{sessionId}/actions`.

```json
{"actions":[{"type":"pointer","id":"finger","parameters":{"pointerType":"touch"},"actions":[
  {"type":"pointerMove","origin":"viewport","x":500,"y":1400,"duration":0},
  {"type":"pointerDown","button":0},
  {"type":"pointerMove","origin":"viewport","x":500,"y":600,"duration":450},
  {"type":"pointerUp","button":0}
]}]}
```

Use explicit waits for changes to the app. The source is a subset of Android view
attributes. Element references use window and view paths plus identity attributes
and a cache of 1,000 references or enough for the latest batch, whichever is larger. Find elements again after list recycling or layout changes.
WebView modes are described above.
See [Requirements](#requirements) for supported hosts and Windows setup.

### Page source compatibility

Each native element search requests a fresh view dump. Byte-identical
replies reuse the parsed tree and any generated XML or XPath document.
The driver can reuse one previous document-wide XPath result for stable
expressions. Scoped searches and time-dependent queries are evaluated
again. Native ID and class lookups do not require a DOM. Exact attribute XPath can also skip the DOM. Other native
expressions use `fontoxpath`, including `matches()` with two arguments and
`ends-with()`. Class names and supported functions can differ from UiAutomator2.
See the [XPath comparison](docs/comparisons.md).

The driver clips child rectangles to visible parent bounds, filters empty
Compose interop hosts and maps DecorView and AndroidComposeView to the widget
classes seen in UI Automator. Package is derived from the window title when
possible. Missing Compose scrollability is inferred from child overflow.
Focusable and long-clickable may also be inferred. These approximations can
differ from Android accessibility semantics. Do not rely on absolute paths,
drawing order, accessibility metadata or window IDs being identical.

## License

[Apache License 2.0](LICENSE)
