# Compose comparison

Run the same WebDriver commands through Appium CLI with three configurations.

- `socket` uses the installed ApkSim driver and a normal APK launch.
- `uia2` uses the Comparison adapter and UiAutomator2 Server 9.11.1 under
  instrumentation. The adapter forwards commands with Appium JWProxy over
  localhost to port 6790. This isolates UI operations from ADB forwarding and
  the official UiAutomator2 driver's session bootstrap.
- `tuned` uses the same runner with `waitForIdleTimeout` set to 0 and read back.
  Both runner modes disable ID autocompletion so that bare Compose tags work.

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

For independent Linux setup, run `npm ci` in the driver directory, then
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

For a comparison against the pre-change driver, extract the old lib directory
under this checkout so both versions use the same Node dependencies. The
baseline must be trusted. The driver modules run directly on the host.

```sh
mkdir -p .lab/baseline
git archive 977d99c lib | tar -x -C .lab/baseline
node bench/paired.mjs .lab/baseline/lib/driver.mjs paired.jsonl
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
