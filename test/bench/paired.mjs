// Compare two driver builds on the very same running UI. Use separate Appium
// BaseDriver HTTP endpoints and alternate their request order each round.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {appendFileSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';

import {server} from '@appium/http-server';
import {routeConfiguringFunction} from 'appium/driver.js';

import {ApkSimDriver} from '../../build/lib/driver.js';
import {request, socketPath} from '../../build/lib/socket.js';
import {lookup} from './lookup.mjs';

const [baseline, file] = process.argv.slice(2);
const {ApkSimDriver: Previous} = await import(pathToFileURL(resolve(baseline)));
const instance = 'pair-' + Date.now().toString(36);
const {ANDROID_CLI, APKSIM_APP} = process.env;
const servers = [];
async function endpoint(Driver, port) {
  const driver = new Driver();
  const host = await server({
    routeConfiguringFunction: routeConfiguringFunction(driver),
    port,
    hostname: '127.0.0.1',
    basePath: '',
  });
  servers.push(host);
  const call = async (path, body, method = body ? 'POST' : 'GET') => {
    const response = await fetch('http://127.0.0.1:' + port + path, {
      method,
      body: JSON.stringify(body),
      headers: {'Content-Type': 'application/json'},
      signal: AbortSignal.timeout(15000),
    });
    const {value} = await response.json();
    assert(response.ok, value?.message);
    return value;
  };
  const {sessionId} = await call('/session', {
    capabilities: {
      alwaysMatch: {platformName: 'Android', 'appium:automationName': 'ApkSim', 'appium:apksimInstance': instance},
      firstMatch: [{}],
    },
  });
  assert(sessionId);
  return (path, body, method) => call('/session/' + sessionId + path, body, method);
}

writeFileSync(file, '', {flag: 'wx'});
const proc = spawn(
  ANDROID_CLI,
  ['--no-metrics', 'apksim', '--', APKSIM_APP, '--instance', instance, '--headless', '--timeout', '180'],
  {env: {...process.env, ANDROID_CLI_APKSIM: '1'}, detached: true, stdio: 'ignore'},
);
const clients = [];
try {
  for (let i = 0; i < 200; i++) {
    if (
      await request(socketPath(instance), 'dump-views')
        .then((b) => b.includes('"Ready"'))
        .catch(() => false)
    )
      break;
    if (proc.exitCode !== null || i === 199) throw Error('App launch failed');
    await delay(100);
  }
  clients.push(['before', await endpoint(Previous, 4795)]);
  clients.push(['after', await endpoint(ApkSimDriver, 4796)]);
  for (let index = 0; index <= 12; index++) {
    for (const [backend, cmd] of clients) {
      const row = {backend, index};
      await lookup(cmd, row);
      appendFileSync(file, JSON.stringify(row) + '\n');
    }
    clients.reverse();
  }
} finally {
  await Promise.allSettled(clients.map(([, cmd]) => cmd('', undefined, 'DELETE')));
  await Promise.allSettled(servers.map((host) => host.close()));
  if (proc.exitCode === null && !proc.signalCode) process.kill(-proc.pid, 'SIGTERM');
}
