# ApkSim and UiAutomator2 comparisons

These historical runs answer two different questions. The first includes
session startup and teardown. The second measures a different app workflow
inside a session. Compare columns within each table only.

## 1. What happens when UiAutomator2 runs on ApkSim?

On 2026-12-14, the same Windows host ran both configurations sequentially.
Both used Appium 3.4.2, UiAutomator2 Driver 7.0.0, Server 9.11.1 and Node
24.14.0 with the default idle settings. Both displays were 1080 × 2400 at
420 dpi. The fixture was `dev.example.simcheck`.

- Android Emulator 36.4.10 used a Pixel 6 API 36 Google APIs x86_64 AVD,
  4 vCPUs, 2 GB RAM, WHPX, SwiftShader, standard ADB and forced app launch.
- ApkSim API 37 used Android CLI 1.1.17205650 on Ubuntu 24.04 x64 under WSL 2,
  a custom local ADB relay and a JUnit listener to launch the app from
  instrumentation. Reproducing this setup requires those extra components.
  Changing the device serial alone is insufficient.

[All 12 samples](../bench/ua2-runtime.csv) are in milliseconds. Each environment
ran six new sessions on one Appium process. The table shows medians for runs
2–6. Timings cover the HTTP request through reading its JSON response. The
total excludes environment boot, installation, Appium startup and the
emulator's 20-second stabilization period.

| Operation (ms) | UA2 on Emulator | UA2 on ApkSim |
| --- | ---: | ---: |
| Create session and open app | 8673.0 | 2596.1 |
| First page source | 831.7 | 52.0 |
| First XPath lookup | 1500.1 | 70.7 |
| Accessibility ID lookup | 41.6 | 49.2 |
| Click response | 171.5 | 69.4 |
| Click through verified text change | 541.4 | 575.8 |
| Screenshot | 956.6 | 234.1 |
| All screen operations including PNG verification | 4220.1 | 1125.5 |
| Delete session | 732.3 | 330.1 |
| **Session creation through deletion** | **13569.6** | **4049.8** |

The median total fell by **70.2%** (3.35× speedup). Emulator times kept
improving. Using only the last three runs gives **2.92×**. Accessibility ID
lookup and a click followed by text verification were slightly slower on
ApkSim. The first XPath query was `//android.widget.Button[@text="Ready"]`.
These results include different OS versions and launch paths. They cannot
isolate ADB overhead or predict repeated XPath performance. This experiment
did not compare both runtimes with `waitForIdleTimeout=0`.

## 2. How does the control socket compare with UA2 on the same runtime?

The [Compose experiment](../bench/README.md#local-results) ran on ApkSim
API 37 in all three modes. The comparison adapter contacted the instrumented
UA2 server over localhost, bypassing ADB forwarding and the full UA2 driver.
This earlier Appium 3.4.2 run excludes process and session startup. Each
column is the median of six measured samples after one warm-up.

| Operation (ms) | Control socket | UA2 default | UA2 idle 0 |
| --- | ---: | ---: | ---: |
| Page source | 6.70 | 24.20 | 25.68 |
| First ID lookup | 5.38 | 589.44 | 8.20 |
| XPath | 4.86 | 29.84 | 28.30 |
| Input with readback | 91.31 | 23.56 | 40.52 |
| Swipe | 453.92 | 485.96 | 485.83 |
| Screenshot | 152.51 | 172.78 | 173.52 |
| **Whole Compose workflow** | **1458.77** | **2100.12** | **1524.82** |

The socket workflow took **30.5% less time** than UA2 with default idle
handling and **4.3% less** with the UA2 idle timeout set to zero. The first
ID lookup explains most of the default-idle gap. The socket driver spent
more time focusing the editor and checking IME readiness. The total includes
a 600 ms settling delay after the swipe.

For the separate [native compatibility and lifecycle checks](../README.md#sharing-a-native-test-with-uiautomator2),
the official UA2 driver used standard ADB on an API 35 Android Emulator.
The ApkSim driver used the [control socket](architecture.md) on API 37.
Those checks verify behavior and do not supply timing data for these tables.
