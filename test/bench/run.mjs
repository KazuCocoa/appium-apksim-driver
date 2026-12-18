import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {appendFileSync, mkdirSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';

import {request, socketPath} from '../../build/lib/socket.js';
import {exercise} from './flow.mjs';

const {ANDROID_CLI, APKSIM_APP, APKSIM_TEST_APP, APKSIM_RUNNER} = process.env;
const instance = 'bench-' + Date.now().toString(36);
const cli = ['--no-metrics', 'apksim', '--'];
const env = {...process.env, ANDROID_CLI_APKSIM: '1'};
const readyMarker =
  {calendar: 'month_view_background', files: 'TestFolder001'}[env.APKSIM_BENCH] ?? '"Ready"';
const count = Number(process.argv[2] ?? 6);
const file = process.argv[3] ?? 'run-' + Date.now() + '.jsonl';
const url = 'http://127.0.0.1:4786';
const status = () =>
  fetch('http://127.0.0.1:6790/status', {signal: AbortSignal.timeout(1000)}).then((r) => r.json());
const elapsed = (t) => Number((performance.now() - t).toFixed(3));

async function call(path, body, method = body ? 'POST' : 'GET') {
  const res = await fetch(url + path, {
    method,
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(25000),
  });
  const {value} = await res.json();
  if (!res.ok) throw Error(path + ' ' + JSON.stringify(value).slice(0, 500));
  return value;
}

async function trial(backend, index) {
  const socket = backend === 'socket';
  const timeout = env.APKSIM_BENCH_TIMEOUT ?? '90';
  const args = socket
    ? [APKSIM_APP, '--instance', instance, '--headless', '--timeout', timeout]
    : [
        'am',
        '--instance',
        instance,
        'instrument',
        '-w',
        '-r',
        '--timeout',
        timeout,
        '-e',
        'disableAnalytics',
        'true',
        APKSIM_RUNNER,
      ];
  if (socket && env.APKSIM_PROFILE) args.push('--profile', env.APKSIM_PROFILE);
  const proc = spawn(ANDROID_CLI, [...cli, ...args], {
    env,
    detached: true,
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let tail = '';
  proc.stderr.on('data', (data) => {
    tail = (tail + data).slice(-1500);
  });
  const closed = new Promise((resolve) => proc.once('close', resolve));
  try {
    const start = performance.now();
    for (;;) {
      if (proc.exitCode !== null || elapsed(start) > 45000) throw Error('Launch failed ' + tail);
      const ready = socket
        ? await request(socketPath(instance), 'dump-views')
            .then((b) => b.includes(readyMarker))
            .catch(() => false)
        : await status()
            .then((r) => r.value.ready)
            .catch(() => false);
      if (ready) break;
      await delay(100);
    }
    await delay(500);
    const row = {index, backend};
    if (env.APKSIM_BENCH === 'ruby') {
      const script = fileURLToPath(new URL('./client.rb', import.meta.url));
      const output = execFileSync('ruby', [script], {
        env: {...env, BACKEND: backend, APKSIM_INSTANCE: instance, APPIUM_URL: url},
        encoding: 'utf8',
        timeout: 60000,
      });
      Object.assign(row, JSON.parse(output.trim().split('\n').at(-1)));
    } else {
      await exercise(call, row, instance);
    }
    console.log('PASS', JSON.stringify(row));
    appendFileSync(file, JSON.stringify(row) + '\n');
  } finally {
    try {
      process.kill(-proc.pid, 'SIGTERM');
    } catch (err) {
      if (err.code !== 'ESRCH') throw err;
    }
    const timer = setTimeout(() => {
      try {
        process.kill(-proc.pid, 'SIGKILL');
      } catch {}
    }, 2500);
    await closed;
    clearTimeout(timer);
  }
}

const modes = process.argv.slice(4);
if (!modes.length) modes.push('socket', 'uia2', 'tuned');
assert(modes.every((x) => ['socket', 'uia2', 'tuned'].includes(x)));
assert(Number.isSafeInteger(count) && count >= 0);
if (env.APKSIM_BENCH === 'files' || modes.some((m) => m !== 'socket')) {
  if (
    await status()
      .then(() => true)
      .catch((e) => e.cause?.code !== 'ECONNREFUSED')
  )
    throw Error('Port 6790 occupied');
  for (const apk of [APKSIM_APP, APKSIM_TEST_APP])
    execFileSync(ANDROID_CLI, [...cli, 'install', '--instance', instance, apk], {env, timeout: 60000});
}
if (env.APKSIM_BENCH === 'files') {
  const dir = env.HOME + '/.apksim/run/' + instance + '/sdcard';
  for (let i = 1; i <= 180; i++)
    mkdirSync(dir + '/TestFolder' + String(i).padStart(3, '0'), {recursive: true});
}
writeFileSync(file, '', {flag: 'wx'});
const appium = spawn(
  process.execPath,
  [process.env.CLI, '--address', '127.0.0.1', '--port', '4786', '--log-no-colors'],
  {stdio: 'inherit'},
);
try {
  for (let i = 0; i < 180; i++) {
    if (appium.exitCode !== null) throw Error('Appium exited');
    if (await call('/status').catch(() => null)) break;
    if (i === 179) throw Error('Appium did not become ready');
    await delay(200);
  }
  for (let i = 0; i <= count; i++) {
    for (const backend of modes) {
      try {
        await trial(backend, i);
      } catch (err) {
        console.error('FAILED', backend, err);
        process.exitCode = 1;
      }
    }
    modes.push(modes.shift());
  }
} finally {
  appium.kill();
}
