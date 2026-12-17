# appium-apksim-driver

An experimental Appium 4 driver for Android CLI APK simulator instances.
The driver connects to the simulator's local Unix socket.
The protocol is undocumented. The tested combination is Android CLI 1.1.17205650,
Appium 4.1.0 and Node.js 24.15 on Ubuntu 24.04 x64 under WSL 2.

## Install and run

Use the same Linux user and HOME for the Android CLI and Appium. Use trusted APKs
because apksim executes app code on the host. Bind Appium to loopback.

From the driver checkout, with Appium 4 available on PATH:

```sh
npm ci
npm run build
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

## Managed sessions on Linux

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
package by name. When both are supplied, the driver checks the package after
launch. Managed sessions preserve the named instance by default. Explicit
`appium:noReset: false` runs the APK in a separate temporary instance
and discards that instance on session deletion. This also works with a
previously installed standalone APK. Split packages require noReset enabled.
A managed session closes its process on deletion even with noReset enabled.
Full reset is unsupported. Omit both launch capabilities to attach as above.

## TypeScript, Ruby and device commands

The implementation and unit tests use strict TypeScript. Run `npm test` with
Node.js 22.22.2+ (22.x), 24.15+ (24.x) or 26+. Rebuild after editing.
The [Ruby client example](examples/compose.rb) uses the Compose fixture and
the managed server above. Set `APKSIM_APP` to its absolute APK path.

```sh
gem install appium_lib_core -v 14.5.1 --no-document
ruby examples/compose.rb
```

Managed sessions accept the following optional capabilities.

| Capability | Values |
| --- | --- |
| `appium:apksimProfile` | phone, phone-small, tablet, foldable, tv, wear, auto |
| `appium:apksimNightMode` | true or false |
| `appium:apksimSensorPose` | portrait, reverse-portrait, landscape, reverse-landscape, flat, face-down |

Orientation and window resizing use the simulator display. Resizing requires
both dimensions (1–4096 px) with the window at the origin. Keyboard visibility
reflects the host IME request. Hide sends Escape when requested and verifies
the result. Native Android alerts support text, accept and dismiss using
framework resource IDs. Custom dialogs may need ordinary element commands.
Selenium log endpoints expose up to 500 recent logcat lines per read with
retrieval timestamps. Repeated reads use the previous last line as a cursor.

App state supports the session package only (4 for reachable and 1 for stopped).
Use terminate and activate on managed sessions. After a crash or closed activity,
call activate to relaunch, then locate elements again. Commands that might have
changed the app are never automatically replayed.

## Native ID lookup

ApkSim matches IDs exactly. Use the literal Compose test tag (for example,
`editor`) or the full Android resource ID (for example, `com.example:id/save`).
For shared tests, set `appium:settings[disableIdLocatorAutocompletion]` to
`true` only in the UiAutomator2 capabilities. ApkSim needs no extra setting.

## Sharing a native test with UiAutomator2

[The Compose compatibility test](bench/native-compat.mjs) sends the same
WebDriver requests to either backend. Build the Compose fixture, start the
corresponding server and set `APPIUM_URL` if it is not on localhost:4723.
Use a dedicated test device. Both sessions request a clean app start.

For ApkSim, enable managed launch as above and pass the server-side APK path.

```sh
APPIUM_CAPS='{"platformName":"Android","appium:automationName":"ApkSim","appium:app":"/path/to/compose-check-debug.apk","appium:apksimInstance":"compat","appium:noReset":false}' node bench/native-compat.mjs
```

For UiAutomator2, replace the serial and APK path with the ones on its host.

```sh
APPIUM_CAPS='{"platformName":"Android","appium:automationName":"UiAutomator2","appium:app":"/path/to/compose-check-debug.apk","appium:udid":"emulator-5582","appium:noReset":false,"appium:settings[disableIdLocatorAutocompletion]":true}' node bench/native-compat.mjs
```

The test checks native attributes, activity and package names, Unicode input,
clear, and visible rows after relative and multi-step swipes. It ran on an
API 35 Android Emulator with UiAutomator2 Driver 7.0.0 and on ApkSim API 37.
The test uses the list rectangle to accommodate different screen offsets.

- Native `getAttribute` accepts case-insensitive names. `name` reads the text.
  Missing descriptions and hints return the string `"null"`. Unknown names,
  including `packageName` and `index`, return the WebDriver `unknown command`
  error. Use `package` for the package name. The XML still exposes `index`
  and uses the original attribute names and values for XPath.
- `currentActivity` shortens a class in the current package to a leading-dot
  name such as `.activities.MainActivity`. Classes outside the package keep
  their full name.

## Native windows

Page source and locators use the focused window by default. Set
`enableMultiWindows` to `true` via Appium settings to include background
windows. Back, active element and element name are supported. The
`/appium/device/current_package` and `/appium/device/current_activity` session
routes infer the component from the window title when available. Re-query
list rows after scrolling. The driver uses a path and a small set of attributes
including row text to detect recycled views. Identical rows can be ambiguous.

## Experimental WebView support

Use a managed session with `appium:apksimWebView` set to `true`.
Include [ApkSimWebView.java](webview/ApkSimWebView.java) **only in the test
build**. Call `io.appium.apksim.ApkSimWebView.attach(view)` on the UI thread
once for a JavaScript-enabled WebView. See [the example activity](webview/MainActivity.java).
The helper connects to a local abstract Unix socket with a per-launch token.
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
node webview/smoke.mjs /path/to/webview-demo.apk
```

### WebView-only instrumentation for an unchanged APK

For your own application, install a separate Android instrumentation APK signed
with the same test key. The launcher activity must contain a JavaScript-enabled
WebView within 15 seconds. This session controls the first matching WebView.
It has no native socket or native context. Keep using the in-app helper for
hybrid tests. The test manifest must name the target application ID.

With Android SDK Platform 35, Build Tools 36.0.0 and the test signing credentials
in `TEST_KEYSTORE` and `TEST_STORE_PASS`, run the following in Bash. Use a
dedicated instance. The example application ID is `dev.example.simcheck`.
The provider install is necessary on the tested CLI build under instrumentation.

```sh
export ANDROID_CLI_APKSIM=1 DROIDSIM_WEBVIEW=1
runner=$(bash webview/build-runner.sh dev.example.simcheck | tail -1)
provider="$HOME/.android/cli/packs/1.1.17205650/apksim/lib/apksim/webview/webview.apk"
for apk in "$APKSIM_APP" "$runner" "$provider"; do
  android --no-metrics apksim -- install --instance web-test "$apk"
done
```

Start the managed server from that environment. Use `appium:apksimInstance`
set to `web-test`, `appium:appPackage` set to the application ID and
`appium:apksimWebViewRunner` set to true. Omit `appium:app` and other launch
options. The example smoke test expects the DOM in [MainActivity.java](webview/MainActivity.java)
with the helper import and attach call removed.

```sh
APKSIM_WEB_RUNNER=web-test node webview/smoke.mjs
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

Try these tool calls on the [Compose fixture](https://github.com/KazuCocoa/appium-apksim-driver/tree/main/fixture).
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
- W3C touch actions use one touch source and button 0. Start each gesture
  with a viewport or native element move, then press, move or pause as
  needed, and release. While pressed, `origin: "pointer"` adds offsets to the
  previous position. Move and pause durations are limited to 0–5000 ms each.
  The driver does not retain pointer coordinates across gestures.
- Keyboard actions accept one source with complete keyDown/keyUp pairs.
  Printable characters use the simulator's text input. Special keys include
  Backspace, Tab, Enter, Escape, Space, arrows and Delete. Modifier chords
  and holding keys between commands are unsupported.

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
and a 1,000-entry cache. Find elements again after list recycling or layout changes.
Multi-touch is unsupported. WebView modes are described above.
Native Windows and macOS were not tested as driver hosts.

### Page source compatibility

Each native element search requests a fresh view dump. Byte-identical
replies reuse the parsed tree and any generated XML or XPath document.
The driver can reuse one previous document-wide XPath result for stable
expressions. Scoped searches and time-dependent queries are evaluated
again. Native ID and class lookups do not require a DOM. Exact attribute XPath can also skip the DOM. Other native
expressions use `fontoxpath`, including `matches()` with two arguments and
`ends-with()`. Class names and supported functions can differ from UiAutomator2.
See the [XPath comparisons](bench/README.md#native-xpath-on-fossify-apps).
The driver clips child rectangles to visible parent bounds, filters empty
Compose interop hosts and maps DecorView and AndroidComposeView to the widget
classes seen in UI Automator. Package is derived from the window title when
possible. Missing Compose scrollability is inferred from child overflow.
Focusable and long-clickable may also be inferred. These approximations can
differ from Android accessibility semantics. Do not rely on absolute paths,
drawing order, accessibility metadata or window IDs being identical.

## XPath performance compared with UiAutomator2

On a 1080 × 2400 ApkSim phone, repeated searches took 7.3–8.7 ms with
this driver and 17.6–26.6 ms with UiAutomator2 Server 9.11.1 at
`waitForIdleTimeout=0`. Each row reports milliseconds per Appium request.
Lower is faster.

| App and XPath | ApkSim | UA2 idle 0 | UA2 default |
| --- | ---: | ---: | ---: |
| File Manager, exact text | 7.77 | 17.61 | 17.67 |
| File Manager, AND | 7.32 | 18.34 | 18.34 |
| File Manager, contains() | 7.47 | 17.61 | 17.89 |
| File Manager, matches() | 7.40 | 19.11 | 19.80 |
| File Manager, position | 7.40 | 18.35 | 17.82 |
| Calendar, exact resource ID | 8.57 | 21.14 | — |
| Calendar, AND | 8.69 | 21.64 | — |
| Calendar, contains() | 8.07 | 25.16 | — |
| Calendar, matches() | 8.24 | 26.60 | — |
| Calendar, position | 8.06 | 22.03 | — |
| Calendar, first AND lookup after changing month | 14.34 | 24.61 | — |

Both backends ran on ApkSim. A comparison adapter forwarded requests to
the instrumented UA2 server over localhost. Measurements exclude ADB
forwarding and session startup. Repeated searches use an unchanged screen.
The final row measures the first lookup on a changed screen, after a
700 ms settling interval. A dash means the configuration was not measured.

See the [measurement protocol and samples](bench/README.md#uiautomator2-comparison-after-xpath-result-reuse)
and the [Compose benchmarks](bench/README.md).

### Tall File Manager screen

At 720 × 8000 and 160 dpi, both backends showed the same 131 item names
in the same order. The XML contained 700 views on ApkSim and 698 on UA2,
excluding the hierarchy root. Times below are milliseconds per repeated
single-element search for `TestFolder002`.

| XPath | ApkSim | UA2 idle 0 | UA2 default |
| --- | ---: | ---: | ---: |
| Exact text | 29.37 | 97.06 | 100.76 |
| AND | 29.05 | 103.18 | 102.62 |
| contains() | 29.24 | 101.50 | 101.35 |
| matches() | 29.79 | 105.65 | 106.25 |
| Position | 30.38 | 101.94 | 104.45 |

This stress test used a modified phone profile in an isolated copy of the
ApkSim pack. See the [setup and limitations](bench/README.md#tall-screen-comparison).
