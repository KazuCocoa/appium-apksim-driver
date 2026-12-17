import {execFile, spawn} from 'node:child_process';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {basename, dirname, isAbsolute, join} from 'node:path';
import {promisify} from 'node:util';
import {setTimeout as wait} from 'node:timers/promises';

import {request, socketPath} from './socket.js';

export interface LaunchOptions {
  apksimInstance: string;
  app?: string;
  appPackage?: string;
  apksimProfile?: string;
  apksimNightMode?: boolean;
  apksimSensorPose?: string;
  apksimWebView?: boolean;
  apksimWebViewRunner?: boolean;
  noReset?: boolean;
}

const cli = ['--no-metrics', 'apksim', '--'];
const executable = () => process.env.ANDROID_CLI || 'android';

const profiles = ['phone', 'phone-small', 'foldable', 'tablet', 'tv', 'wear', 'auto'];

export function launchArgs({app, appPackage, apksimInstance, apksimProfile}: LaunchOptions) {
  if (apksimProfile != null && !profiles.includes(apksimProfile)) throw Error('Unsupported apksim profile');
  socketPath(apksimInstance);
  if (appPackage && !/^\w+(?:\.\w+)*$/.test(appPackage)) throw Error('Invalid appPackage');
  if (app && (!isAbsolute(app) || !app.endsWith('.apk'))) throw Error('Expected an absolute local .apk path');
  if (!app && !appPackage) throw Error('Expected app or appPackage');
  const args = [...cli, ...(app ? [app] : ['run', appPackage!]), '--instance', apksimInstance, '--headless'];
  if (apksimProfile) args.push('--profile', apksimProfile);
  return args;
}

const running = new Set();

// --fresh erases the entire named instance, including other installed packages.
// For a clean launch, run the original APK in a private temporary instance.
async function installedApk({apksimInstance, appPackage}: LaunchOptions) {
  const args = [...cli, 'list', '--instance', apksimInstance, '--json'];
  const {stdout} = await promisify(execFile)(executable(), args, {
    env: {...process.env, ANDROID_CLI_APKSIM: '1'},
    timeout: 15000,
  });
  const pkg = JSON.parse(stdout).find((item: {packageName: string}) => item.packageName === appPackage);
  if (!pkg) throw Error('Package is not installed: ' + appPackage);
  if (pkg.splits?.length) throw Error('Clean launch of split APKs requires noReset=true or a standalone APK');
  const file = pkg.baseApk;
  if (!file?.startsWith('/data/app/') || file.includes('..') || !file.endsWith('/base.apk')) {
    throw Error('Unexpected installed APK path');
  }
  return join(dirname(socketPath(apksimInstance)), file);
}

export async function launch(opts: LaunchOptions, env?: NodeJS.ProcessEnv, connected?: () => boolean) {
  if (process.platform !== 'linux') throw Error('Managed apksim sessions require Linux');
  const instance = opts.apksimInstance;
  let args = launchArgs(opts);
  if (opts.apksimWebViewRunner) {
    if (
      !connected ||
      !opts.appPackage ||
      opts.app ||
      opts.noReset === false ||
      opts.apksimProfile ||
      opts.apksimNightMode != null ||
      opts.apksimSensorPose ||
      opts.apksimWebView
    ) {
      throw Error('WebView runner requires an installed appPackage and no other launch options');
    }
    args = [
      ...cli,
      'am',
      '--instance',
      instance,
      'instrument',
      '-w',
      '-r',
      '-e',
      'appPackage',
      opts.appPackage,
      'io.appium.apksim.test/io.appium.apksim.WebViewRunner',
    ];
  }
  let path = socketPath(instance);
  if (running.has(instance)) throw Error('Instance already in use');
  running.add(instance);
  let temp: string | undefined;
  const release = async () => {
    running.delete(instance);
    if (temp) await rm(temp, {recursive: true, force: true});
  };
  try {
    if (opts.noReset === false) {
      const app = opts.app || (await installedApk(opts));
      const root = dirname(dirname(path));
      await mkdir(root, {recursive: true});
      temp = await mkdtemp(join(root, 'clean-'));
      path = socketPath(basename(temp));
      args = launchArgs({...opts, app, apksimInstance: basename(temp)});
    }
    let stop: (() => Promise<void>) | undefined = await start(args, path, env, connected);
    return {
      path,
      async terminate() {
        await stop?.();
        stop = undefined;
      },
      async restart() {
        await this.terminate();
        stop = await start(args, path, env, connected);
      },
      async stop() {
        try {
          await this.terminate();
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

async function start(args: string[], path: string, env?: NodeJS.ProcessEnv, connected?: () => boolean) {
  try {
    await request(path, 'ping');
    throw Error('Instance already running. Attach without app or appPackage');
  } catch (err) {
    if (!['ENOENT', 'ECONNREFUSED'].includes((err as NodeJS.ErrnoException).code ?? '')) throw err;
  }
  const child = spawn(executable(), args, {
    env: {...process.env, ...env, ANDROID_CLI_APKSIM: '1'},
    detached: true,
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let tail = '';
  child.stderr.on('data', (chunk) => {
    tail = (tail + chunk).slice(-1000);
  });
  const closed = new Promise<void>((resolve) => {
    child.once('error', (err) => {
      tail = err.message;
      resolve();
    });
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
      if ((err as NodeJS.ErrnoException).code !== 'ESRCH') throw err;
    }
    await closed;
  };
  try {
    const deadline = performance.now() + 45000;
    while (performance.now() < deadline) {
      if (!child.pid || child.exitCode !== null || child.signalCode) break;
      if (connected) {
        if (connected()) return () => stop();
        await wait(50);
        continue;
      }
      const dump = await request(path, 'dump-views', 1500).catch(() => null);
      if (dump && JSON.parse(dump.toString()).windows.some((w: {root?: object}) => w.root))
        return () => stop(true);
      await wait(40);
    }
    throw Error('Launch failed: ' + tail);
  } catch (err) {
    await stop();
    throw err;
  }
}
