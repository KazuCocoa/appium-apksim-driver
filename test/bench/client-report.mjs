import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const columns = ['source', 'accessibility', 'xpath', 'text'];
console.log('| Client | Backend | Source | Accessibility ID | XPath | Text |');
console.log('| --- | --- | ---: | ---: | ---: | ---: |');
for (const [i, client] of ['Ruby', 'Node.js'].entries()) {
  const data = readFileSync(process.argv[i + 2], 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  for (const backend of ['socket', 'uia2', 'tuned']) {
    const rows = data.filter((r) => r.backend === backend && r.index > 0);
    assert.deepEqual(
      rows.map((r) => r.index),
      [1, 2, 3],
    );
    const values = columns.map((column) => {
      const times = rows.map((r) => r[column]);
      assert(times.every((t) => Number.isFinite(t) && t > 0));
      return times.sort((a, b) => a - b)[1].toFixed(2);
    });
    console.log('| ' + [client, backend, ...values].join(' | ') + ' |');
  }
}
