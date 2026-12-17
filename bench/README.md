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

Before the engine change, a separate [synthetic test](tree-cost.mjs) measured only ApkSim's selector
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

## Native XPath on Fossify apps

Appium 4.1.0 on WSL 2, Node 24.15.0 and Android CLI 1.1.17205650.
“Before” is f932180 (`xpath` first, then `fontoxpath` on error). “After”
uses `fontoxpath` directly with named attribute lookup. Wildcards still
use the default DOM facade. Both versions bypass the DOM for simple exact
attribute searches. UA2 is the comparison adapter above with idle timeout 0.
All three run on ApkSim. These numbers exclude ADB and session startup.

[Samples](fossify.jsonl) are milliseconds per Appium request. Each cell is
the median of three session means, with 20 sequential requests per mean.
We discarded session 0 and checked the target once before each timed loop.
Query order rotates. Batches ran separately with some concurrent host activity.
Small differences can reflect load. The exact path did not change.

| App and backend | Exact | AND | contains | matches | Position |
| --- | ---: | ---: | ---: | ---: | ---: |
| File Manager before | 8.17 | 9.22 | 10.67 | 11.31 | 9.64 |
| File Manager after | 7.60 | 9.13 | 9.85 | 9.37 | 8.77 |
| File Manager UA2 | 22.28 | 22.20 | 27.85 | 29.34 | 26.50 |
| Calendar before | 7.83 | 9.91 | 9.73 | 11.20 | 8.53 |
| Calendar after | 8.46 | 9.13 | 9.44 | 11.70 | 8.83 |
| Calendar UA2 | 21.76 | 20.31 | 25.52 | 26.32 | 20.68 |
| Tall File Manager before | 30.67 | 36.35 | 44.85 | 52.85 | 39.16 |
| Tall File Manager after | 31.86 | 42.69 | 43.46 | 55.34 | 37.51 |

- [File Manager 1.6.5](https://github.com/FossifyOrg/File-Manager/releases/tag/1.6.5)
  showed 13 item names at phone size. Both engines and UA2 found TestFolder002
  with all five single-element queries. The XML contained 109 views on ApkSim
  and 107 on UA2. Filtering by the TestFolder prefix before indexing excludes
  the default Android directory.
- [Calendar 1.12.2](https://github.com/FossifyOrg/Calendar/releases/tag/1.12.2)
  returned 42 day cells, except the position query which selects day cell 15.
  First and last labels matched. For the first AND lookup after switching months
  the medians were 13.66 ms before, 13.81 ms after and 24.20 ms on UA2
  (18 individual calls each, excluding clicks and 700 ms settling time).
- On Calendar, both returned 42 hits for a sequence comparison and for
  `ends-with(lower-case(@resource-id),"month_view_background")`.
  UA2 returned 42 for `matches(@resource-id,"MONTH_VIEW_BACKGROUND$","i")`.
  FontoXPath 3.34.0 rejects the third argument. For this ASCII pattern,
  use `matches(lower-case(@resource-id),"month_view_background$")`.
  In Settings, Language matched by text and ID on both. Its class was
  `org.fossify.commons.views.MyTextView` on ApkSim and `android.widget.TextView`
  on UA2. An engine change cannot resolve that hierarchy difference.
- The tall profile (720 × 8000, 160 dpi) exposed 131 item names and 700 views.
  The original socket-only run used an explicit profile. See the later
  [paired UA2 run](#tall-screen-comparison) for the same viewport on both backends.
  Timing was sensitive to the first group of calls after launch.
  For example, the three new AND means were 82.67, 36.57 and 42.69 ms.

### Reproducing the app runs

Use the environment and server APKs from the Compose setup. Place the upstream
`file-manager-17-foss-release.apk` and `calendar-25-foss-release.apk` under
`.lab/` as `files.apk` and `calendar.apk`. Run `./bench/build.ps1 -App files`
and `./bench/build.ps1 -App calendar` in PowerShell. This signs local test
copies with the same disposable key as the instrumentation runner. Use
isolated instances and the English locale. File Manager creates 180 empty
test folders in the new instance's virtual storage.

```sh
for app in files calendar; do
  APKSIM_BENCH=$app APKSIM_APP="$PWD/.lab/$app/app.apk" \
    APKSIM_TEST_APP="$PWD/.lab/$app-runner.apk" \
    node bench/run.mjs 3 "$app.jsonl" socket tuned
done
```

For the tall run set `APKSIM_PROFILE` to a phone profile JSON with the
dimensions above and run just `socket` with `APKSIM_BENCH=files`.

### Steady state and engine cost

We also ran one tall session per version with `APKSIM_BLOCKS=6` and
`node bench/run.mjs 0 blocks.jsonl socket`. We discarded the first block and
took the median of five block means (20 calls per query, rotating order).

| Tall File Manager | Exact | AND | contains | matches | Position |
| --- | ---: | ---: | ---: | ---: | ---: |
| Before | 30.58 | 35.94 | 35.77 | 38.34 | 38.44 |
| After | 30.60 | 37.37 | 34.68 | 37.88 | 36.32 |

These end-to-end differences range from a 5.5% improvement to a 4.0% slowdown.
Even exact lookup without a DOM costs about 31 ms. Every call still reads the
view dump to detect changes. These runs predate the one-query cache measured below.

[Replay](replay.mjs) compares ordered element paths and times the same saved
700-view File Manager dump on Windows with Node 24.24.0. Run it with
`node bench/replay.mjs path/to/previous/build/lib/source.js files.json`,
where files.json is the tall screen's dump-views response. Times exclude
transport and snapshot creation. Fresh trees include DOM construction.
Each median uses 11 samples after four warm-ups, alternating engine order.

| Query | Reused before | Reused after | Fresh before | Fresh after |
| --- | ---: | ---: | ---: | ---: |
| AND | 6.706 | 6.722 | 9.264 | 9.083 |
| contains | 5.698 | 3.640 | 7.070 | 4.718 |
| matches | 10.838 | 7.106 | 12.433 | 10.210 |
| Position | 10.069 | 6.455 | 14.942 | 9.522 |

On the 500-sibling synthetic test, the new reused-tree AND and matches
medians were 5.063 and 6.120 ms. That larger gain does not generalize to
the nested File Manager tree. We chose FontoXPath to avoid evaluating
newer expressions twice and to reduce evaluation time on wide hierarchies.

The replay also accepts [RICO](https://www.interactionmining.org/archive/rico)
hierarchy JSON files. Four queries on each of 14 archived screens gave the
same ordered paths before and after (58–300 visible views after conversion).
Screen IDs were 1428, 2576, 4003, 4671, 17058, 22069, 29323, 38343, 40381,
41912, 47203, 54791, 57080 and 68519. This checks driver changes offline.
Only the live tests above compare against the UA2 server.

### Where screen-read time goes

Run `node bench/dump-cost.mjs INSTANCE` against an idle, running ApkSim
instance on Linux. The [probe](dump-cost.mjs) uses the control socket directly.
It times 30 calls after five warm-ups. These are separate experiments in ms,
not additive phases. Replay sends a saved frame through a local Node Unix
socket without asking the simulator to walk the UI.

| File Manager | Phone median | Tall median | Tall p95 |
| --- | ---: | ---: | ---: |
| dump-views and byte comparison | 8.069 | 31.950 | 36.960 |
| windows and JSON parsing | 0.652 | 0.555 | 0.654 |
| ping | 0.512 | 0.471 | 0.536 |
| Replay full response | 0.947 | 1.586 | 3.822 |
| Decode and parse saved JSON | 0.567 | 2.375 | 2.800 |
| Build tree from parsed JSON | 0.028 | 0.429 | 0.542 |

All 35 dumps per profile were byte-identical (272,177 and 1,501,096 bytes).
The driver already skips parsing and rebuilding on identical dumps. Replay
suggests limited scope for further socket-only improvements. It cannot
isolate time spent inside the simulator.

Current package and activity now read the focused window title and fall back
to the full hierarchy if it lacks a component. Both profiles gave the same
component through either command. Accepting or dismissing a dialog button
and tapping an unfocused editor reuse the element resolved within that
operation. Focus is checked again after the tap. Separate WebDriver searches
still request fresh dumps, even on a stationary screen.

### Repeated XPath on an unchanged screen

In a separate comparison against 73f07be, the driver kept one document-wide
query result on the parsed tree. Each search still fetched the full dump.
A changed byte or multi-window setting invalidates the tree. Scoped searches
bypass this cache. On repetition, queries with function calls are checked
against a list of deterministic XPath functions. Unknown functions are
evaluated again. Simple exact attribute queries retain their direct scan.

We used the tall File Manager screen with the same six-block protocol
described above. These are median block means in ms per WebDriver search.
The `dense-reuse` rows in [fossify.jsonl](fossify.jsonl) contain the raw means.

| Version | Exact | AND | contains | matches | Position |
| --- | ---: | ---: | ---: | ---: | ---: |
| 73f07be | 31.21 | 35.66 | 33.90 | 36.19 | 35.35 |
| One-query cache | 31.02 | 30.96 | 30.31 | 30.02 | 30.21 |

This measures repeated queries, with one session per version. It does not
predict a speedup when changing selectors or navigating between screens.
The replay script clears the result cache before timing engine evaluation.
The synthetic test reports repeat, reused DOM and fresh tree separately.

### UiAutomator2 comparison after XPath result reuse

The [phone results](../README.md#xpath-performance-compared-with-uiautomator2)
use commit a8f8505, Appium 4.1.0, Node 24.15.0 and Android CLI 1.1.17205650
on WSL 2. Filter [the samples](fossify.jsonl) by label `a8f8505`.
`socket` is ApkSim, `tuned` is UA2 with idle timeout zero, and `uia2` keeps
the server's default idle timeout. Use the signed test copies described above.

- File Manager 1.6.5 showed 13 item names on both backends. Each selector
  returned TestFolder002. We ran six blocks per session and discarded the
  first. Each reported value is the median of five 20-call means with
  rotating selector order. The default UA2 session ran separately.
- Calendar 1.12.2 returned 42 dates, or one date for the positional query.
  We alternated backend order and discarded the first of four sessions per
  backend. Each value is the median of three 20-call means. The first lookup
  after switching months is the median of 18 individual calls per backend.
  The benchmark checked the date label after each transition.

```sh
export APKSIM_APP="$PWD/.lab/files/app.apk" APKSIM_TEST_APP="$PWD/.lab/files-runner.apk"
APKSIM_BENCH=files APKSIM_BLOCKS=6 node bench/run.mjs 0 phone.jsonl socket tuned
APKSIM_BENCH=files APKSIM_BLOCKS=6 node bench/run.mjs 0 default.jsonl uia2
export APKSIM_APP="$PWD/.lab/calendar/app.apk" APKSIM_TEST_APP="$PWD/.lab/calendar-runner.apk"
APKSIM_BENCH=calendar node bench/run.mjs 3 months.jsonl tuned socket
```

### Tall screen comparison

The [tall screen results](../README.md#tall-file-manager-screen) use the
same driver code as a8f8505 and the same File Manager test data. The
[raw samples](fossify.jsonl) have label `a8f8505-tall`. Each backend used
one session with six blocks. After discarding block zero we took the
median of five 20-call means per selector. The three sessions ran in
sequence (socket, tuned, uia2). Small differences between idle settings
can reflect run order. Source and label checks ran outside the timed loops.

All 18 blocks had identical first-view bounds and ordered label hashes.
The complete hierarchy differed by two views. The selectors target the
same item near the start of the list. The results describe repeated lookups
on a stationary screen and do not measure scrolls or refreshes.

#### Running the tall comparison

In Android CLI 1.1.17205650 on Linux, `am instrument` did not accept
`--profile`. Setting a named profile as the default in the user config
changed the selection shown by `profiles` but the instrumented app still
reported 1080 × 2400 and 13 item names. Changing only the built-in
`phone.json` in a **private copy** of the pack gave both launch paths the
same geometry. This workaround depends on the pack layout of that release.

Use the File Manager environment above, with absolute paths for the Android
CLI and Appium entry point. Allow about 710 MB for the pack copy. In a
Linux shell, create a fresh test home and keep the original Appium driver
registry. Do not edit the installed pack.

```sh
(
  set -eu
  export APPIUM_HOME="${APPIUM_HOME:-$HOME/.appium}"
  packs=".android/cli/packs/1.1.17205650"
  lab=$(mktemp -d)
  echo "Test home: $lab"
  mkdir -p "$lab/$packs"
  cp -a "$HOME/$packs/apksim" "$lab/pack"
  ln -s "$lab/pack" "$lab/$packs/apksim"
  node --input-type=module - "$lab/pack/lib/apksim/config/profiles/phone.json" <<'JS'
import {readFileSync, writeFileSync, lstatSync} from 'node:fs';
const path = process.argv[2];
if (!lstatSync(path).isFile()) throw Error('Expected a regular profile file');
const phone = JSON.parse(readFileSync(path, 'utf8'));
writeFileSync(path, JSON.stringify({...phone, width: 720, height: 8000, densityDpi: 160}));
JS
  export HOME="$lab"
  unset APKSIM_PROFILE
  export APKSIM_APP="$PWD/.lab/files/app.apk" APKSIM_TEST_APP="$PWD/.lab/files-runner.apk"
  APKSIM_BENCH=files APKSIM_BLOCKS=6 APKSIM_BENCH_TIMEOUT=300 \
    node bench/run.mjs 0 tall.jsonl socket tuned uia2
)
```

Before comparing timings, check `bounds`, `items` and `namesHash` in every
block. The hash covers the ordered item labels from the XML. Each block also
checks that the number of labels matches the live XPath result count.
