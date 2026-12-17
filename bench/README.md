# Compose comparison

Run the same WebDriver commands through Appium CLI with three configurations.

- `socket` uses the installed ApkSim driver and a normal APK launch.
- `uia2` uses the Comparison adapter and UiAutomator2 Server 9.11.1 under
  instrumentation. The adapter forwards commands with Appium WebDriverProxy over
  localhost to port 6790. This isolates UI operations from ADB forwarding and
  the official UiAutomator2 driver's session bootstrap.
- `tuned` uses the same runner with `waitForIdleTimeout` set to 0 and read back.
  The Compose flow disables ID autocompletion for bare tags on both runner modes.

## Appium 4 clients

Appium 4.1.0, Node 24.15.0, Ruby 3.3.6, appium_lib_core 14.5.1,
Selenium Ruby 4.55.0 and Android CLI 1.1.17205650 on WSL 2 Ubuntu 24.04.
Each number is the median of three round means in milliseconds per command.
A separate initial round and one call per operation per round are excluded.
Each measured mean uses 20 sequential calls on the same Compose screen.
The Ruby client and Node fetch ran in separate batches. These short samples
include HTTP and Appium overhead and do not isolate language performance.
Some sessions overlapped with other test work. The client runs use accessibility
ID and class XPath and do not depend on ID autocompletion.

| Client | Backend | Source | Accessibility ID | XPath | Text |
| --- | --- | ---: | ---: | ---: | ---: |
| Ruby | socket | 3.78 | 3.90 | 3.24 | 2.81 |
| Ruby | uia2 | 11.87 | 5.69 | 11.31 | 3.27 |
| Ruby | tuned | 12.04 | 5.53 | 11.27 | 3.34 |
| Node.js | socket | 4.96 | 5.00 | 4.92 | 3.43 |
| Node.js | uia2 | 12.08 | 5.86 | 12.28 | 4.52 |
| Node.js | tuned | 11.51 | 5.48 | 11.69 | 3.32 |

Use the fixture, driver registration and environment variables below first.

```sh
gem install appium_lib_core -v 14.5.1 --no-document
APKSIM_BENCH=ruby node bench/run.mjs 3 ruby.jsonl
APKSIM_BENCH=node node bench/run.mjs 3 node.jsonl
node bench/client-report.mjs ruby.jsonl node.jsonl
```

[Raw Ruby samples](ruby-v4.jsonl) and [Node samples](node-v4.jsonl).
The comparison uses a proxy to UiAutomator2 Server on the same simulator.
It excludes Android Emulator startup, ADB and the full UiAutomator2 driver.

### XPath and UI hierarchy size

[Selector samples](xpath-v4.jsonl) from a separate Appium 4 Node.js run on
the unchanged Compose screen. All five selectors target the same row.
We checked the text before timing each selector and rotated the order each
round. Each cell is the median of three 20-request means in ms, excluding
the warm-up round. No screenshots, input or startup are in these timings.

| Selector | ApkSim | UiAutomator2 idle 0 |
| --- | ---: | ---: |
| ID | 3.21 | 6.49 |
| Exact resource-id XPath | 2.80 | 11.24 |
| Class and two predicates joined by AND | 4.22 | 13.01 |
| contains() | 4.00 | 11.46 |
| matches() | 4.01 | 11.07 |

The driver checks the simulator on each lookup. It can reuse the parsed
tree when the dump is identical. An exact attribute XPath can skip the DOM.
The small difference between ID and exact XPath is within the spread of these
samples. Prefer IDs when available.

A separate [synthetic test](tree-cost.mjs) measured only ApkSim's selector
evaluation on Windows with Node 24.24.0. It excludes transport and snapshot
creation. It uses 20 samples after five warm-ups. On 500 sibling TextViews
with a reused tree, median lookup times were 0.013 ms for ID, 0.065 ms for
exact XPath, 47.7 ms for compound XPath and 54.8 ms for matches(). With a
new tree the latter two took 49.3 and 54.7 ms. Large hierarchies need
separate measurements. These figures do not compare the two drivers.

```sh
APKSIM_BENCH=xpath node bench/run.mjs 3 xpath.jsonl socket tuned
node bench/tree-cost.mjs
```

### Concurrent Compose sessions

The [1, 2 and 4 session smoke run](scale-v4.jsonl) completed one warm-up and
one measured batch at each width. A [separate 4-session run](scale4-more.jsonl)
used one warm-up and three measured batches. Medians for that second run follow.
Startup includes the app or instrumentation launch. PSS is the total for Appium
and simulator process groups before lookups. Each session performs 100 lookups
per locator. Throughput is aggregate across all four sessions.

| Backend | All ready (s) | PSS (MiB) | ID/s | XPath/s |
| --- | ---: | ---: | ---: | ---: |
| socket | 1.96 | 1474 | 791 | 995 |
| tuned | 3.96 | 1956 | 550 | 295 |

```sh
node bench/profile.mjs out.jsonl 4 4 socket,tuned
node bench/profile-report.mjs out.jsonl
```

### Driver regression check

We ran the driver from 721f29a with its Appium imports adapted to the Appium 4
ES modules, then alternated baseline and new requests on a single Compose
screen. [The first run](pair-v4.jsonl) showed 7.2% higher source latency
with six faster rounds out of twelve. After element ID reuse was added,
[the second run](pair-final.jsonl) gave the following medians. These samples
measure warm lookups, not changes in Appium server start time. Differences
between runs can be larger than small changes in the medians.

| 100 requests | Baseline (ms) | Final (ms) | Change |
| --- | ---: | ---: | ---: |
| Source | 159.73 | 157.56 | -1.4% |
| ID | 178.69 | 167.46 | -6.3% |
| Accessibility ID | 191.94 | 172.84 | -9.9% |
| XPath | 183.89 | 171.64 | -6.7% |
| Compound XPath | 206.97 | 182.10 | -12.0% |
| Text | 159.38 | 151.28 | -5.1% |

## Fixture

From the repository root, use PowerShell 7, a JDK 21 installation, Gradle
9.9.1, Android SDK platforms 35 and 37, and Build Tools 36.0.0. Set ANDROID_HOME.
The build script expects JUnit 4.13.2 in the Gradle cache and the APKs from
UiAutomator2 Server 9.11.1 under the default Appium home. Check the paths in
[build.ps1](build.ps1) if using a different layout. The script generates a
local test key and signs both APKs with it.

```powershell
./bench/build.ps1
```

The runner loads the Compose fixture's DEX files first to avoid a
Lifecycle.Event.Companion error in the older AndroidX classes bundled with
the server. Use the resulting APKs only in a dedicated test instance.

## Run

For independent Linux setup, run `npm ci && npm run build` in the driver directory, then
register both the driver directory and its `bench` subdirectory with
`appium driver install --source=local` in an isolated APPIUM_HOME.
Run from the driver directory with the same user and environment.

```sh
export CLI="$PWD/node_modules/appium/index.js"
export ANDROID_CLI=/path/to/android
export APKSIM_APP="$PWD/fixture/build/outputs/apk/debug/compose-check-debug.apk"
export APKSIM_TEST_APP="$PWD/.lab/compose-runner.apk"
export APKSIM_RUNNER=io.appium.uiautomator2.server.test/androidx.test.runner.AndroidJUnitRunner
node bench/run.mjs 6 output.jsonl
node bench/report.mjs output.jsonl
```

Ports 4786 and 6790 must be free. To test the socket driver alone, append
`socket` to the run command. No runner or comparison adapter is required in
that mode. The benchmark leaves simulator data on disk.

## Measurement

Each mode gets a warm-up (index 0). The first mode rotates each round.
Each trial launches a new process and creates a new WebDriver session.
Startup and session management are excluded. The initial XML must contain Ready
and exclude Row 9. Input, clear, Unicode input and clicks include text readback.
Scroll uses a 450 ms finger movement followed by 600 ms of settling time. The
latter is included in total only. Selection includes finding and tapping row 9
and verifying Selected 9 in the status field. The PNG header and dimensions
are checked. The screen pixels and the entire XML trees are not compared.


## Local results

Appium 3.4.2, Node 24.15, Android CLI 1.1.17205650 on WSL 2 (Ubuntu x64), API 37, 1080 × 2400. The test completed all 21 sessions, including three warm-ups.

Median milliseconds, 6 samples per mode

| Step | ApkSim | UiAutomator2 | UiAutomator2 idle 0 |
| --- | ---: | ---: | ---: |
| source | 6.70 | 24.20 | 25.68 |
| find | 5.38 | 589.44 | 8.20 |
| xpath | 4.86 | 29.84 | 28.30 |
| accessibility | 4.58 | 6.35 | 6.20 |
| input | 91.31 | 23.56 | 40.52 |
| clear | 45.48 | 47.93 | 43.06 |
| unicode | 31.55 | 36.77 | 31.70 |
| submit | 28.69 | 35.17 | 33.62 |
| swipe | 453.92 | 485.96 | 485.83 |
| select | 30.09 | 45.48 | 45.84 |
| screenshot | 152.51 | 172.78 | 173.52 |
| total | 1458.77 | 2100.12 | 1524.82 |

The socket run took 30.5% less time than the default-idle runner and 4.3% less than the zero-idle runner. The first ID lookup accounts for most of the difference with default idle handling. The socket driver took longer to type into an initially unfocused field. It taps the editor and checks IME readiness before sending text. The Unicode step reuses the focused field. Use explicit synchronization when disabling idle waits.

## Session, memory and lookup scaling

Use the same environment as above. Rebuild the runner with this checkout
so the test listener can assign distinct HTTP and MJPEG ports. Leave 4787,
16790–16793 and 16890–16893 free on the Linux host.

```sh
node bench/profile.mjs profile.jsonl 1,2,4 4
node bench/profile-report.mjs profile.jsonl
```

Each configuration launches a fresh process per simulator and connects all
sessions through one running Appium CLI. The first of four batches is a
warm-up. Execution order rotates. Each client writes a distinct string to
the editor and checks it after all clients have finished typing. A warm-up
lookup for each selector precedes 100 sequential ID searches for the editor
and 100 sequential XPath searches for the status label per session. Each
response must contain a WebDriver element ID. Sessions run concurrently.

- Session time measures POST /session with the backend already listening.
  The zero-idle setting is applied after session creation. The ready metric
  starts before launching Android CLI and ends when every session returns
  source containing Ready. It includes the session and settings calls.
  Appium startup and explicit APK provisioning are excluded. The socket
  workflow launches an APK file and the comparison runs instrumentation.
- Batch time ends at the final client's response. Throughput uses all
  requests divided by that elapsed time. These are repeated lookups on
  a stable tree. Results do not predict searches after UI transitions.
- CPU time sums user and kernel ticks in the Appium and simulator process
  groups, normalized to 100 requests. The load generator is excluded.
  Memory is summed proportional set size (PSS) from Linux smaps_rollup,
  sharing the cost of shared pages. Samples are taken before the loops
  and after each loop. These are snapshots and do not measure peak use.
- Compare the [summary](PROFILE.md) with the [raw data](profile-results.jsonl).

## Source compatibility and regression checks

With the environment from the Run section, use the same screen, selectors
and WebDriver calls for the socket and both comparison modes:

```sh
APKSIM_BENCH=compat node bench/run.mjs 0 compat.jsonl
APKSIM_BENCH=lookup node bench/run.mjs 6 lookup.jsonl socket tuned
```

Set APKSIM_SOURCE_DIR to an existing directory to save XML for each session.
Files use the backend name and index and must not already exist. On the
fixture, both sources had 19 nodes including the hierarchy root. The socket
driver emits empty resource-id and content-desc values where UiAutomator2
can omit them, and Compose host focusability can differ. The editor had
18 socket attributes and 29 UiAutomator2 attributes. The test sends
Backspace separately after focusing the editor. Sending a, b and Backspace
in a single action sequence left ab on UiAutomator2 and a on the socket
driver in a separate trial.

The compatibility checks are specific to the 1080 × 2400 fixture at 420 dpi.
They compare 8 XPath match counts against both parsed source and live searches,
including the absolute path to the editor, clipped bounds of the bottom row,
and the list's scrollability. They also verify scoped searches, element states,
element PNG dimensions, keyboard input, tap and submission. The implicit timeout
check runs on the socket driver only. The comparison adapter passes lookups
straight to the instrumentation server. It does not emulate the Android
driver's client-side implicit wait.

### Paired measurements

Use a trusted, compiled Appium 4 driver for the baseline. The original
measurements below were collected on Appium 3 with the legacy driver.

```sh
node bench/paired.mjs /absolute/path/to/previous/build/lib/driver.js paired.jsonl
node bench/paired-report.mjs paired.jsonl
```

This test uses two Appium BaseDriver HTTP endpoints (ports 4795 and 4796)
and one running Compose instance. It alternates driver order, rotates
operation order, discards the warm-up and compares 12 paired rounds. All
requests in one round use a stable screen. The table reports the change
between medians. These timings exclude initialization and do not cover a
constantly changing view hierarchy.

| 100 requests | Before (ms) | After (ms) | Change | Faster rounds |
| --- | ---: | ---: | ---: | ---: |
| source | 386.31 | 372.30 | -3.6% | 10/12 |
| id | 186.69 | 175.78 | -5.8% | 10/12 |
| accessibility | 189.69 | 171.62 | -9.5% | 10/12 |
| xpath | 204.08 | 174.43 | -14.5% | 11/12 |
| compound | 199.92 | 181.10 | -9.4% | 9/12 |
| text | 375.09 | 362.08 | -3.5% | 9/12 |

[Raw paired samples](paired-results.jsonl). In a separate test using Appium CLI
with fresh launches (6 measured rounds), the source and text medians increased
by 1.5% and 1.8%, respectively, while ID, accessibility ID and both XPath
queries improved. Small differences varied across runs. The paired test does
not establish a guarantee for other apps or larger screens.
