# Performance comparisons on ApkSim

For the official driver, [compare UiAutomator2, Android CLI and ApkSim](android-cli.md)
on latency, model input size and session coexistence.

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

## Screenshot and XPath costs within the ApkSim driver

These measurements compare two builds of the ApkSim driver on the same
running app. The baseline is `d039120`. The optimized build is `2c31ef3`.
The host used WSL 2, Node.js 24.15.0 and Android CLI 1.1.17205650 in
headless mode. Compose had 18 visible views. Fossify File Manager had
109 at 1080 × 2400 and 700 at 720 × 8000.

### Screenshot latency

Each cell shows **before → after** in milliseconds. Each pair alternated
the order of the two builds. We discarded two warm-up pairs and took the
median of eight pairs. Times include the live control socket request and
Base64 encoding. Element requests also include a fresh bounds lookup.
They exclude WebDriver HTTP transport and client decoding.

| Screen | Full screenshot | Element covering the frame | Single row label |
| --- | ---: | ---: | ---: |
| Compose | 101.59 → 100.50 | 273.74 → 103.33 | 152.84 → 145.94 |
| File Manager | 108.06 → 106.33 | 298.46 → 113.45 | 162.19 → 162.66 |
| File Manager (700 views) | 239.14 → 237.62 | 694.43 → 267.71 | 389.03 → 386.51 |

A full screenshot already returns the simulator's PNG directly. In a
separate probe, the first bytes arrived after 98, 105 and 234 ms respectively.
Receiving the rest and converting to Base64 together took about 1 ms or less.
Changing the host encoder cannot speed up that wait.

For an element covering the frame, matching its bounds against the captured
PNG's dimensions avoids decoding and re-encoding the image. Partial crops
still decode the full frame. A fixed PNG filter and zlib's default strategy
reduce encoding work on large crops. With saved frames, cropping the top
half of the tall display took 257 → 159 ms including decode and Base64.
Small labels benefit less. Compression ratios depend on image content.

We compared decoded RGBA pixels with the corresponding region of each
capture. Separate live frames can differ even when the view tree is stable.

### XPath latency

The same alternating design used two warm-up pairs and 24 measured pairs.
Times include a live view dump. The first lookup cleared the previous dump
before each request to force a fresh tree. The scoped lookup searched
repeatedly from the same root element on a stationary screen.

| Screen | First tag and attribute match (ms) | Repeated scoped lookup (ms) |
| --- | ---: | ---: |
| Compose | 2.81 → 2.14 | 2.29 → 2.19 |
| File Manager | 8.45 → 7.16 | 7.73 → 7.07 |
| File Manager (700 views) | 37.48 → 29.46 | 31.30 → 28.79 |

The selectors matched `Row 3` or `TestFolder002` by tag and text, for
example `//android.widget.TextView[@text="Row 3"]`. The scoped version used
`.//`. Both builds returned the expected element.

Replaying the 700-view dump without socket I/O isolated the driver costs.
Building the tree and finding a tag with an exact text predicate took
4.35 → 0.20 ms because the lookup skipped DOM construction. Repeated
scoped `contains()` queries took 4.84 → 2.25 ms by retaining only the last
parent's isolated DOM. The expression still runs on every scoped lookup.

General XPath expressions still use FontoXPath. In 120 fresh-DOM trials
per expression on the tall dump, median times changed by at most 1.6%
for compound conditions, `contains()`, `matches()` and positional queries.
Run `node test/bench/tree-cost.mjs` after building to compare fresh trees,
reused DOMs and repeated lookups on synthetic trees.

## Page Source compatibility check

Compared `4aa453d` and `732af92` using [paired HTTP requests](../test/bench/paired.mjs)
on WSL 2. Both drivers attached to the same running Compose app on the
default profile. Each of three runs alternated the order for 12 measured
rounds after warm-up. Values are medians across 36 batches of 100 requests.
This isolates the XML change from the extra system views in `phone-bars`.

| Operation | Before (ms) | After (ms) |
| --- | ---: | ---: |
| Source | 157.98 | 157.61 |
| ID | 171.68 | 171.02 |
| Accessibility ID | 174.71 | 171.61 |
| XPath by ID | 171.56 | 169.69 |
| Compound XPath | 173.56 | 172.91 |
| Element text | 154.11 | 153.34 |

Individual runs varied in both directions. The small median differences
do not establish a speedup. On a saved 700-node File Manager tree,
serialization fell from 297,200 to 285,946 characters and from 3.25 to
3.11 ms per call (median of 30 alternating batches of 25). A slower
`contains()` result on a reused tree did not repeat over 150 alternating
samples (2.46 vs 2.43 ms). These replay times exclude socket and HTTP I/O.
