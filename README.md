# appium-apksim-driver

An experimental Appium 3 driver for Android CLI APK simulator instances.
The driver connects to the simulator's local Unix socket.
The protocol is undocumented. The tested combination is Android CLI 1.1.17205650,
Appium 3.4.2 and Node.js 24.15 on Ubuntu 24.04 x64 under WSL 2.

## Install and run

Use the same Linux user and HOME for the Android CLI and Appium. Use trusted APKs
because apksim executes app code on the host. Bind Appium to loopback.

From the driver checkout, with Appium 3 available on PATH:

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
- W3C touch actions support one viewport tap, long press or swipe. Use a
  zero-duration move, down, optional pause up to 5000 ms, optional move lasting
  1–5000 ms and up. Use button 0.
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
There is no WebView or multi-touch support.
Native Windows and macOS were not tested as driver hosts.

### Page source compatibility

Each read requests a fresh view dump. Byte-identical replies reuse the most
recent parsed tree and any generated XML or XPath document. Native lookups
do not require a DOM. XPath uses the XPath 1.0 engine from the xpath package.
The driver clips child rectangles to visible parent bounds, filters empty
Compose interop hosts and maps DecorView and AndroidComposeView to the widget
classes seen in UI Automator. Package is derived from the window title when
possible. Missing Compose scrollability is inferred from child overflow.
Focusable and long-clickable may also be inferred. These approximations can
differ from Android accessibility semantics. Do not rely on absolute paths,
drawing order, accessibility metadata or window IDs being identical.

See the [Compose benchmark and results](https://github.com/KazuCocoa/appium-apksim-driver/blob/main/bench/README.md) for the UiAutomator2 comparison.
