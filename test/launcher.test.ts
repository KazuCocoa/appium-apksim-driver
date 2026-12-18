import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

import {launch} from '../lib/launch.js';

for (const runner of [false, true]) {
  test(
    runner
      ? 'passes WebView credentials only through the runner environment'
      : 'a descendant holding stderr cannot block launcher cleanup',
    {
      skip: process.platform !== 'linux',
      timeout: 5000,
    },
    async (t) => {
      const dir = await mkdtemp(join(tmpdir(), 'launcher-'));
      const original = process.env.ANDROID_CLI;
      t.after(async () => {
        if (original === undefined) delete process.env.ANDROID_CLI;
        else process.env.ANDROID_CLI = original;
        await rm(dir, {recursive: true, force: true});
      });

      // The helper holds the pipe outside the launcher's process group.
      const cli = join(dir, 'android');
      await writeFile(
        cli,
        `#!/usr/bin/env node
if (process.argv.includes('help')) {
  console.log('am instrument');
  process.exit(0);
}
const {spawn} = require('node:child_process');
if (process.argv.includes('instrument')) {
  const token = process.env.APKSIM_WEB_TOKEN;
  if (token === 'test-token' && !process.argv.join(' ').includes(token)) console.error('private token');
  process.exit(1);
}
const helper = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 6000)'], {
  detached: true, stdio: ['ignore', 'ignore', 'inherit'],
});
helper.unref();
console.error('launcher exited');
`,
        {mode: 0o755},
      );
      process.env.ANDROID_CLI = cli;
      const opts = {apksimInstance: 'demo', appPackage: 'demo', apksimWebViewRunner: runner};
      if (runner) {
        await assert.rejects(
          launch(opts, {APKSIM_WEB_TOKEN: 'test-token'}, () => false),
          /private token/,
        );
      } else {
        await assert.rejects(launch(opts), /launcher exited/);
      }
    },
  );
}
