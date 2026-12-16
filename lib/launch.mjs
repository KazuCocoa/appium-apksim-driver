import {execFile, spawn} from 'node:child_process';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {basename, dirname, isAbsolute, join} from 'node:path';
import {promisify} from 'node:util';
import {setTimeout as wait} from 'node:timers/promises';

import {request, socketPath} from './socket.mjs';

const cli = ['--no-metrics', 'apksim', '--'];
const executable = () => process.env.ANDROID_CLI || 'android';

export function launchArgs({app, appPackage, apksimInstance}) {
  socketPath(apksimInstance);
  if (appPackage && !/^\w+(?:\.\w+)*$/.test(appPackage)) throw Error('Invalid appPackage');
  if (app && (!isAbsolute(app) || !app.endsWith('.apk'))) throw Error('Expected an absolute local .apk path');
  if (!app && !appPackage) throw Error('Expected app or appPackage');
  return [...cli, ...(app ? [app] : ['run', appPackage]), '--instance', apksimInstance, '--headless'];
}

const running = new Set();

// --fresh erases the entire named instance, including other installed packages.
// For a clean launch, run the original APK in a private temporary instance.
async function installedApk({apksimInstance, appPackage}) {
  const args = [...cli, 'list', '--instance', apksimInstance, '--json'];
  const {stdout} = await promisify(execFile)(executable(), args, {
    env: {...process.env, ANDROID_CLI_APKSIM: '1'},
    timeout: 15000,
  });
  const pkg = JSON.parse(stdout).find((item) => item.packageName === appPackage);
  if (!pkg) throw Error('Package is not installed: ' + appPackage);
  if (pkg.splits?.length) throw Error('Clean launch of split APKs requires noReset=true or a standalone APK');
  const file = pkg.baseApk;
  if (!file?.startsWith('/data/app/') || file.includes('..') || !file.endsWith('/base.apk')) {
    throw Error('Unexpected installed APK path');
  }
  return join(dirname(socketPath(apksimInstance)), file);
}

export async function launch(opts, env) {
  if (process.platform !== 'linux') throw Error('Managed apksim sessions require Linux');
  const instance = opts.apksimInstance;
  let args = launchArgs(opts);
  let path = socketPath(instance);
  if (running.has(instance)) throw Error('Instance already in use');
  running.add(instance);
  let temp;
  const release = async () => {
    running.delete(instance);
    if (temp) await rm(temp, {recursive: true, force: true});
  };
  try {
    if (opts.noReset === false) {
      const app = opts.app || await installedApk(opts);
      const root = dirname(dirname(path));
      await mkdir(root, {recursive: true});
      temp = await mkdtemp(join(root, 'clean-'));
      path = socketPath(basename(temp));
      args = launchArgs({app, apksimInstance: basename(temp)});
    }
    const stop = await start(args, path, env);
    return {
      path,
      async stop() {
        try {
          await stop();
        } finally {
          await release();
        }
      },
    };
  } catch (err) {
    await release();
    throw err;
  }
}

async function start(args, path, env) {
  try {
    await request(path, 'ping');
    throw Error('Instance already running. Attach without app or appPackage');
  } catch (err) {
    if (!['ENOENT', 'ECONNREFUSED'].includes(err.code)) throw err;
  }
  const child = spawn(executable(), args, {
    env: {...process.env, ...env, ANDROID_CLI_APKSIM: '1'},
    detached: true,
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let tail = '';
  child.stderr.on('data', (chunk) => { tail = (tail + chunk).slice(-1000); });
  const closed = new Promise((resolve) => {
    child.once('error', (err) => { tail = err.message; resolve(); });
    child.once('close', () => resolve());
  });
  const stop = async (graceful = false) => {
    if (!child.pid || child.exitCode !== null || child.signalCode) return;
    try {
      if (graceful) {
        await request(path, 'quit', 1500).catch(() => {});
        await Promise.race([closed, wait(1500, null, {ref: false})]);
        if (child.exitCode !== null || child.signalCode) return;
      }
      process.kill(-child.pid, 'SIGTERM');
      await Promise.race([closed, wait(2000, null, {ref: false})]);
      if (child.exitCode === null && !child.signalCode) process.kill(-child.pid, 'SIGKILL');
    } catch (err) {
      if (err.code !== 'ESRCH') throw err;
    }
    await closed;
  };
  try {
    const deadline = performance.now() + 45000;
    while (performance.now() < deadline) {
      if (!child.pid || child.exitCode !== null || child.signalCode) break;
      const dump = await request(path, 'dump-views', 1500).catch(() => null);
      if (dump && JSON.parse(dump).windows.some((w) => w.root)) return () => stop(true);
      await wait(100);
    }
    throw Error('Launch failed: ' + tail);
  } catch (err) {
    await stop();
    throw err;
  }
}
