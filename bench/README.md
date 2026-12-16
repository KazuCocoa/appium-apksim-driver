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
