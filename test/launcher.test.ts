import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

import {startApp} from '../lib/launcher.js';

test(
  'a descendant holding stderr cannot block launcher cleanup',
  {
    skip: process.platform !== 'linux',
    timeout: 4000,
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
const {spawn} = require('node:child_process');
const helper = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 6000)'], {
  detached: true, stdio: ['ignore', 'ignore', 'inherit'],
});
helper.unref();
console.error('launcher exited');
`,
      {mode: 0o755},
    );
    process.env.ANDROID_CLI = cli;
    const run = await startApp('demo', {appPackage: 'demo'}, false);
    await run.exited;
    await Promise.all([run.stop(), run.stop()]);
    assert.equal(run.isRunning, false);
    assert.match(run.diagnostic, /launcher exited/);
  },
);
