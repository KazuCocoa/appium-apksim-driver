# ApkSim Driver architecture

ApkSim Driver is an experimental Appium 4 driver. The Android CLI launches
the app. For native UI operations, the driver sends commands directly to the
running simulator over a Unix socket. This path requires neither ADB nor
UiAutomator2 Server.

```mermaid
flowchart TD
    Client[WebDriver client] -->|HTTP| Server[Appium 4]
    Server --> Driver[ApkSim Driver]
    Driver -->|Package management| Wrapper["@appium/apksim"]
    Wrapper --> CLI[Android CLI]
    Driver -->|App and runner processes| CLI
    CLI -->|Launch| Sim[ApkSim app process]
    Driver <-->|Native commands and replies| Socket[control.sock]
    Socket <--> Sim
    Driver <-->|Snapshots and locators| Tree[Node.js view tree and XPath]
    Driver <-->|Optional authenticated socket| Helper[WebView helper]
    Helper -->|JavaScript| Web[Android WebView]
```

See [UiAutomator2 compatibility](compatibility.md) for portability and
[benchmark comparisons](comparisons.md) for the separate UA2 test configurations.

## Session ownership

| Mode | How to select it | Who owns the process? |
| --- | --- | --- |
| Attach | Supply `appium:apksimInstance` without `appium:app` or `appium:appPackage`. | The caller starts and stops the app. Session deletion leaves it running. |
| Managed native | Add a local APK path or an installed package. | The driver starts and stops the app. With `autoLaunch: false`, it waits for `activateApp`. |
| Managed hybrid | Add `appium:apksimWebView` and an app with the test helper. | The driver owns the app process and bridge. Native commands remain available in `NATIVE_APP`. |
| WebView runner | Use `appium:apksimWebViewRunner` with an installed package and a matching signed runner. | The driver owns the instrumentation process and bridge. Only the web context is available. |

Managed launch requires a host supported by `@appium/apksim` and the server feature
`--allow-insecure apksim:apksim_launch`. The APK runs code on the host.
Use trusted apps, restrict access to the server and assign a separate
instance to each parallel session. See [server setup](../README.md#managed-sessions).

## Launch and shutdown

In a [managed session](../lib/launch.ts), the driver uses `@appium/apksim`
1.2.0 or later for CLI checks, installation, package queries and process
management. It calls `startApp()` for APKs and installed packages and
`startInstrumentation()` for the WebView runner. Both receive bridge
credentials through the child environment when needed.
The driver waits for a window with a root view and checks the requested
activity. For a graceful stop it sends `quit` over the control socket before
using the process handle for cleanup. Restarting the app starts another process.
An attached session connects to an existing control socket and leaves process
ownership to the caller.

The launcher passes arguments as an array. Supply raw paths to the API without
surrounding shell quotes. Installation and startup were verified on WSL 2 with
a filename containing spaces, both quote characters, `$HOME`, `&` and `;`.
When typing a command in a shell, follow that shell's quoting rules.

## Native commands

[The socket client](../lib/socket.ts) opens one Unix connection per simulator
command at `~/.apksim/run/<instance>/control.sock`. A WebDriver request can
require several socket commands. The client writes one line, closes the write
side and checks the reply header and payload length.

| WebDriver operation | Driver implementation |
| --- | --- |
| Page source, find, attributes | Fetch JSON with `dump-views`. Build the tree, serialize XML and evaluate locators in Node.js. Identical snapshots can reuse parsed data. |
| Current activity and package | Read the focused window using `windows`, with a hierarchy fallback. |
| Tap and W3C gestures | Resolve coordinates and timing, then send `input tap`, `input swipe` or individual pointer events. |
| Text entry | Check IME readiness and send `input text` with a JSON-encoded string. This encoding belongs to the socket protocol. |
| Screenshot | Read PNG bytes from `screenshot` and encode the WebDriver response in Node.js. |
| App state | Check reachability with `ping`. Managed sessions can also query installed packages through the CLI. |

See [driver commands](../lib/driver.ts), [device commands](../lib/device.ts),
[W3C action parsing](../lib/actions.ts) and [source and XPath](../lib/source.ts).

## From lookup to click

A native `findElement` followed by `click` illustrates which work happens in
Node.js and when the driver needs a new snapshot.

```mermaid
sequenceDiagram
    participant C as Client
    participant D as Driver
    participant S as ApkSim
    C->>D: Find element by ID
    D->>S: dump-views
    S-->>D: JSON window and view hierarchy
    D->>D: Match the ID and save path and identity
    D-->>C: WebDriver element reference
    C->>D: Click the reference
    D->>S: dump-views
    S-->>D: Current hierarchy
    alt Same element at the saved path
        D->>S: input tap at the current center
        S-->>D: Command result
        D-->>C: Success
    else Missing or changed identity
        D-->>C: Stale element reference
    end
```

Each lookup reads the socket even when the last result was cached. A
byte-identical snapshot can reuse the parsed tree, XML and XPath document.
ID and class lookups scan the tree directly. General XPath expressions use
`fontoxpath`. Only the last eligible document-wide query can reuse its result.

The driver caches 1,000 native element references and expands the cache for larger result sets. References include a
window and view path plus identity attributes. Recycled rows with identical
attributes can be ambiguous. Find elements again after scrolling or restarting.
A successful tap confirms command delivery. Wait for a visible app change
before asserting a result.

## WebView

[The WebView bridge](../lib/webview.ts) uses a separate authenticated local
socket to execute JavaScript through a Java helper. A test app can include
the helper, or a signed instrumentation runner can provide it through
`am instrument`. The runner-only mode has no native control socket.

See [WebView setup](../README.md#experimental-webview-support) for helper and signing requirements.

### Why the driver uses a Java bridge

The driver uses `WebView.evaluateJavascript()` because ChromeDriver could
not establish a DevTools session on the tested ApkSim build. The experimental
TCP proxy is separate from the driver and is not shipped in the npm package.

We enabled WebView debugging in a dedicated test APK on ApkSim API 37
(Android CLI 1.1.17205650, Ubuntu 24.04 under WSL 2). The app used WebView
145.0.7632.218. ChromeDriver 145.0.7632.117 ran on Windows.

| Connection path | Observed behavior |
| --- | --- |
| ChromeDriver Android session | ApkSim's `adbd` did not implement `ps`, so ChromeDriver could not discover the app PID. |
| Explicit `androidDeviceSocket` and `androidExecName` | ChromeDriver skipped PID discovery. ADB registered the forward, but `adbd` refused the `localabstract` connection when traffic arrived. |
| `debuggerAddress` through a loopback TCP proxy | The proxy connected to the WebView Unix socket. Chromium rejected the peer before returning an HTTP response to `/json/version` or `/json/list`. |

The same proxy received HTTP 200 from a control socket in the same APK.
The app reported UID/GID 10000/10000 and observed the proxy as 1000/1000.
Chromium's [Unix socket implementation](https://github.com/chromium/chromium/blob/145.0.7632.218/net/socket/unix_domain_server_socket_posix.cc)
reads the connecting process's credentials with `SO_PEERCRED`.
The [DevTools authorization check](https://github.com/chromium/chromium/blob/145.0.7632.218/content/browser/android/devtools_auth.cc)
requires matching peer UID and GID plus either the WebView process's UID
or an accepted Android account (`shell` or `root`). The proxy ran as a
regular WSL user with a different UID, which explains the rejection.

Revisit ChromeDriver when ApkSim provides an officially supported way for
the host to access WebView DevTools. Verify target discovery, create a
WebDriver session and repeat the [WebView smoke test's DOM assertions](../test/webview/smoke.mjs)
through ChromeDriver before replacing the bridge.
