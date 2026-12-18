import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';

import {createRequest} from '../request.mjs';

export async function checkPort(port) {
  try {
    await createRequest('http://127.0.0.1:' + port, 1000)('/status');
  } catch (err) {
    if (err.cause?.code === 'ECONNREFUSED') return;
  }
  throw Error('Port unavailable: ' + port);
}

export async function startServer(port, logLevel = 'info') {
  await checkPort(port);
  const args = [
    process.env.CLI,
    '--address',
    '127.0.0.1',
    '--port',
    String(port),
    '--log-level',
    logLevel,
    '--log-no-colors',
  ];
  const proc = spawn(process.execPath, args, {detached: true, stdio: ['ignore', 'inherit', 'pipe']});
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
  async function stop() {
    signal('SIGTERM');
    const timer = setTimeout(() => signal('SIGKILL'), 3000);
    await closed;
    clearTimeout(timer);
  }
  const call = createRequest('http://127.0.0.1:' + port, 30000);
  const deadline = performance.now() + 60000;
  while (proc.exitCode === null && proc.signalCode === null && performance.now() < deadline) {
    if (await call('/status').catch(() => null)) return {pid: proc.pid, call, stop};
    await delay(100);
  }
  await stop();
  throw Error('Appium startup failed: ' + tail);
}
