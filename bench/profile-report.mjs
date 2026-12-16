import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const rows = readFileSync(process.argv[2], 'utf8')
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line));
const count = Math.max(...rows.map((row) => row.index));
assert(count >= 1, 'Need warmup and at least one measurement');
const groups = [];
for (const width of new Set(rows.map((row) => row.width))) {
  for (const mode of new Set(rows.map((row) => row.mode))) {
    const all = rows.filter((r) => r.width === width && r.mode === mode);
    assert.deepEqual(
      all.map((r) => r.index),
      Array.from({length: count + 1}, (_, i) => i),
    );
    for (const r of all) {
      for (const arr of [r.session, r.ready, r.id.durations, r.xpath.durations]) {
        assert.equal(arr.length, width);
        assert(arr.every((n) => Number.isFinite(n) && n > 0));
      }
    }
    groups.push({width, mode, data: all.slice(1)});
  }
}
function median(numbers) {
  assert(numbers.every(Number.isFinite));
  const sorted = numbers.toSorted((a, b) => a - b);
  const m = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[m] : (sorted[m - 1] + sorted[m]) / 2;
}

function table(title, columns) {
  console.log('\n## ' + title + '\n');
  const header = ['Sessions', 'Mode', ...Object.keys(columns)];
  console.log('| ' + header.join(' | ') + ' |');
  console.log('| ---: | --- |' + ' ---: |'.repeat(header.length - 2));
  for (const {width, mode, data} of groups) {
    const values = Object.values(columns).map((fn) => median(data.map(fn)).toFixed(2));
    console.log('| ' + [width, mode, ...values].join(' | ') + ' |');
  }
}
console.log('# Compose session and lookup profile\n');
console.log('Medians across ' + count + ' measured batches per configuration. Batch 0 is excluded.');
table('Startup and total memory', {
  'Session median (ms)': (r) => median(r.session),
  'All ready (ms)': (r) => Math.max(...r.ready),
  'Before (MiB)': (r) => r.pssMiB,
  'After ID (MiB)': (r) => r.id.pssMiB,
  'After XPath (MiB)': (r) => r.xpath.pssMiB,
});
for (const name of ['id', 'xpath']) {
  table(name === 'id' ? 'ID' : 'XPath', {
    'Batch (ms)': (r) => r[name].ms,
    'Requests/s': (r) => r[name].rps,
    'CPU ms/100 requests': (r) => r[name].cpuMs / r.width,
  });
}
