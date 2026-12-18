# XPath comparison on ApkSim

The [shared Ruby test](../README.md#run-the-same-ruby-test-on-both-drivers)
checks compatibility with the official UiAutomator2 driver on Android Emulator.
The benchmark below runs both backends **on ApkSim**. A local adapter talks
directly to UiAutomator2 Server 9.11.1 with `waitForIdleTimeout=0`.
Timings exclude ADB forwarding and session startup.

## Repeated File Manager lookups

The same exact-text XPath selected `TestFolder002` on an unchanged screen.
Each number is the median of five blocks of 20 requests after one warm-up
block, in milliseconds per request.

| Display | Visible item names | ApkSim driver | UIA2 server |
| --- | ---: | ---: | ---: |
| 1080 × 2400 | 13 | 7.77 | 17.61 |
| 720 × 8000 | 131 | 29.37 | 97.06 |

The tall profile produced 700 views in ApkSim and 698 in UIA2 with the
same ordered item labels. Repeated queries can reuse XPath results.
These measurements do not predict first lookup or scrolling latency.

Measured with driver revision `a8f8505`, Appium 4.1.0, Android CLI 1.1.17205650
and Fossify File Manager 1.6.5 on WSL 2. [Run the benchmarks](../test/bench/README.md#fossify-xpath-benchmarks)
to measure a different build.
