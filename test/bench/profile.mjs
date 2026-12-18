import assert from 'node:assert/strict';
import {spawn, execFileSync} from 'node:child_process';
import {appendFileSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {availableParallelism, totalmem} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';

import {request, socketPath} from '../../build/lib/socket.js';

import {ELEMENT_KEY as key} from '../../lib/constants.ts';

const {ANDROID_CLI, APKSIM_APP, APKSIM_TEST_APP, APKSIM_RUNNER, CLI} = process.env;
const cli = ['--no-metrics', 'apksim', '--'];
const env = {...process.env, ANDROID_CLI_APKSIM: '1'};
const [file, widths = '1,2,4', reps = '4', modes = 'socket,uia2,tuned'] = process.argv.slice(2);
assert(Number.isSafeInteger(Number(reps)) && Number(reps) > 0);
assert(
  file && CLI && ANDROID_CLI && APKSIM_APP && APKSIM_TEST_APP && APKSIM_RUNNER,
  'Missing output file or environment variable',
);
const sizes = widths.split(',').map(Number);
const backends = modes.split(',');
assert(sizes.every((n) => [1, 2, 4].includes(n)) && backends.every((s) => ['socket', 'uia2', 'tuned'].includes(s)));
const slots = Array.from({length: Math.max(...sizes)}, (_, slot) => ({
  slot,
  instance: 'scale-' + Date.now().toString(36) + '-' + slot,
  port: 16790 + slot,
}));
const hz = Number(execFileSync('getconf', ['CLK_TCK']));
const round = (v) => +v.toFixed(2);
const now = () => performance.now();
const elapsed = (t) => round(now() - t);
const apiPort = 4787;

async function call(path, body, method = body ? 'POST' : 'GET', port = apiPort) {
  const response = await fetch('http://127.0.0.1:' + port + path, {
    method,
    body: JSON.stringify(body),
    headers: {'content-type': 'application/json'},
    signal: AbortSignal.timeout(30000),
  });
  const {value} = await response.json();
  if (!response.ok) throw Error(path + ' ' + value.message?.slice(0, 250));
  return value;
}

function start(exe, args) {
  const proc = spawn(exe, args, {env, detached: true, stdio: ['ignore', 'ignore', 'pipe']});
  let tail = '';
  proc.stderr.on('data', (b) => {
    tail = (tail + b).slice(-1500);
  });
  const closed = new Promise((resolve) => proc.once('close', resolve));
  function signal(sig) {
    try {
      process.kill(-proc.pid, sig);
    } catch (e) {
      if (e.code !== 'ESRCH') throw e;
    }
  }
  return {
    pid: proc.pid,
    async ready(check) {
      const t = now();
      while (proc.exitCode === null && proc.signalCode === null && now() - t < 60000) {
        if (await check().catch(() => false)) return;
        await delay(50);
      }
      throw Error('Startup failed: ' + tail);
    },
    async stop() {
      signal('SIGTERM');
      const timer = setTimeout(() => signal('SIGKILL'), 3000);
      await closed;
      clearTimeout(timer);
    },
  };
}

// Include the Appium and Android CLI process groups, excluding this HTTP client.
function stats(groups, memory = false) {
  let ticks = 0;
  let pss = 0;
  const matched = new Set();
  for (const pid of readdirSync('/proc').filter((n) => Number(n) > 0)) {
    try {
      const line = readFileSync('/proc/' + pid + '/stat', 'utf8');
      // After removing pid and (comm), fields 5, 14 and 15 are pgrp, utime and stime.
      const f = line.slice(line.lastIndexOf(')') + 2).split(' ');
      if (!groups.includes(+f[2])) continue;
      matched.add(+f[2]);
      ticks += Number(f[11]) + Number(f[12]);
      if (memory && f[0] !== 'Z') {
        const data = readFileSync('/proc/' + pid + '/smaps_rollup', 'utf8');
        pss += Number(data.match(/^Pss:\s+(\d+)/m)[1]);
      }
    } catch (err) {
      if (!['ENOENT', 'ESRCH'].includes(err.code)) throw err;
    }
  }
  assert.equal(matched.size, groups.length);
  return memory ? round(pss / 1024) : ticks;
}

const locators = {id: {using: 'id', value: 'editor'}, xpath: {using: 'xpath', value: '//*[@resource-id="status"]'}};
async function workload(clients, groups, locator) {
  const before = stats(groups);
  const begin = now();
  const durations = await Promise.all(
    clients.map(async (cmd) => {
      const start = now();
      for (let n = 0; n < 100; n++) assert((await cmd('/element', locator))[key]);
      return elapsed(start);
    }),
  );
  const ms = elapsed(begin);
  const cpuMs = ((stats(groups) - before) * 1000) / hz;
  return {ms, durations, cpuMs, rps: round((100000 * clients.length) / ms), pssMiB: stats(groups, true)};
}

async function connect(worker, slotInfo, mode, begin, sessions) {
  const {slot, instance, port} = slotInfo;
  const socket = mode === 'socket';
  await worker.ready(async () =>
    socket
      ? (await request(socketPath(instance), 'dump-views')).includes('"Ready"')
      : (await call('/status', undefined, 'GET', port)).ready,
  );
  const t = now();
  const {sessionId} = await call('/session', {
    capabilities: {
      alwaysMatch: {
        platformName: 'Android',
        'appium:automationName': socket ? 'ApkSim' : 'Comparison',
        ...(socket ? {'appium:apksimInstance': instance} : {'appium:comparisonSlot': slot}),
      },
      firstMatch: [{}],
    },
  });
  const session = elapsed(t);
  assert(sessionId);
  sessions.push(sessionId);
  const cmd = (path, body) => call('/session/' + sessionId + path, body);
  if (!socket) {
    await cmd('/appium/settings', {
      settings: {disableIdLocatorAutocompletion: true, ...(mode === 'tuned' ? {waitForIdleTimeout: 0} : {})},
    });
    const settings = await cmd('/appium/settings');
    assert(mode === 'tuned' ? settings.waitForIdleTimeout === 0 : settings.waitForIdleTimeout > 0);
  }
  while (!(await cmd('/source')).includes('text="Ready"')) {
    if (now() - begin > 60000) throw Error('Missing Compose status');
    await delay(50);
  }
  return {cmd, session, ready: elapsed(begin)};
}

async function batch(server, width, mode, index) {
  const sessions = [];
  const active = slots.slice(0, width);
  const begin = now();
  const workers = active.map(({instance, port}) =>
    start(ANDROID_CLI, [
      ...cli,
      ...(mode === 'socket'
        ? [APKSIM_APP, '--instance', instance, '--headless', '--timeout', '150']
        : [
            'am',
            '--instance',
            instance,
            'instrument',
            '-w',
            '-r',
            '--timeout',
            '150',
            '-e',
            'disableAnalytics',
            'true',
            '-e',
            'benchPort',
            String(port),
            APKSIM_RUNNER,
          ]),
    ]),
  );
  try {
    const attempts = await Promise.allSettled(workers.map((p, i) => connect(p, active[i], mode, begin, sessions)));
    for (const r of attempts) if (r.status === 'rejected') throw r.reason;
    const clients = attempts.map((r) => r.value.cmd);
    const groups = [server.pid, ...workers.map((p) => p.pid)];
    const paths = await Promise.all(
      clients.map(async (cmd, i) => {
        const path = '/element/' + (await cmd('/element', locators.id))[key];
        await cmd(path + '/value', {text: 'slot' + i});
        return path;
      }),
    );
    await delay(600);
    await Promise.all(
      clients.map(async (cmd, i) => {
        assert.equal(await cmd(paths[i] + '/text'), 'slot' + i);
        for (const loc of Object.values(locators)) assert((await cmd('/element', loc))[key]);
      }),
    );
    const row = {
      mode,
      width,
      index,
      session: attempts.map((r) => r.value.session),
      ready: attempts.map((r) => r.value.ready),
      pssMiB: stats(groups, true),
    };
    for (const name of ['id', 'xpath']) row[name] = await workload(clients, groups, locators[name]);
    appendFileSync(file, JSON.stringify(row) + '\n');
    console.log('PASS', mode, width, index, row.session, row.ready, row.id.rps, row.xpath.rps, row.pssMiB);
  } finally {
    await Promise.allSettled(sessions.map((id) => call('/session/' + id, undefined, 'DELETE')));
    await Promise.all(workers.map((p) => p.stop()));
  }
}

writeFileSync(file, '', {flag: 'wx'});
console.log('CPUs', availableParallelism(), 'MiB', round(totalmem() / 1048576), 'ticks/s', hz);
for (const port of [apiPort, ...slots.flatMap((s) => [s.port, s.port + 100])]) {
  try {
    await call('/status', undefined, 'GET', port);
    throw Error('Port occupied: ' + port);
  } catch (err) {
    if (err.cause?.code !== 'ECONNREFUSED') throw err;
  }
}
for (const {instance} of slots) {
  for (const apk of [APKSIM_APP, APKSIM_TEST_APP])
    execFileSync(ANDROID_CLI, [...cli, 'install', '--instance', instance, apk], {env, stdio: 'ignore', timeout: 60000});
}
const server = start(process.execPath, [
  CLI,
  '--address',
  '127.0.0.1',
  '--port',
  String(apiPort),
  '--log-level',
  'error',
  '--log-no-colors',
]);
try {
  await server.ready(() => call('/status'));
  for (const width of sizes) {
    for (let i = 0; i < Number(reps); i++) {
      for (const mode of backends) await batch(server, width, mode, i);
      backends.push(backends.shift());
    }
  }
} finally {
  await server.stop();
}
