import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {basename, dirname, isAbsolute, join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';

import {ApkSim, type StartAppOptions} from '@appium/apksim';

import {
  CLI_TIMEOUT_MS,
  DEVICE_PROFILES,
  LAUNCH_COMMAND_TIMEOUT_MS,
  LAUNCH_TIMEOUT_MS,
  WEBVIEW_RUNNER,
} from './constants.js';
import {request, socketPath} from './socket.js';

export interface LaunchOptions {
  apksimInstance: string;
  app?: string;
  appPackage?: string;
  appActivity?: string;
  fullReset?: boolean;
  autoLaunch?: boolean;
  apksimProfile?: string;
  apksimNightMode?: boolean;
  apksimSensorPose?: string;
  apksimWebView?: boolean;
  apksimWebViewRunner?: boolean;
  noReset?: boolean;
}

function createSim(instance: string) {
  return ApkSim.create({instance, androidCli: process.env.ANDROID_CLI, execTimeout: CLI_TIMEOUT_MS});
}

export function appOptions({app, appPackage, appActivity, apksimProfile}: LaunchOptions): StartAppOptions {
  if (apksimProfile != null && !DEVICE_PROFILES.includes(apksimProfile))
    throw Error('Unsupported apksim profile');
  if (appPackage && !/^\w+(?:\.\w+)*$/.test(appPackage)) throw Error('Invalid appPackage');
  if (appActivity != null && !/^\.?[\w$]+(?:\.[\w$]+)*$/.test(appActivity))
    throw Error('Invalid appActivity');
  if (app && (!isAbsolute(app) || !app.endsWith('.apk'))) throw Error('Expected an absolute local .apk path');
  if (!app && !appPackage) throw Error('Expected app or appPackage');
  return {...(app ? {app} : {appPackage: appPackage!}), appActivity, profile: apksimProfile};
}

const running = new Set<string>();

async function installedApk({apksimInstance, appPackage}: LaunchOptions) {
  const sim = await createSim(apksimInstance);
  // listPackages only returns names. A clean session also needs the APK path.
  const stdout = await sim.exec(['list', '--instance', sim.instance, '--json']);
  const pkg = JSON.parse(stdout).find((item: {packageName: string}) => item.packageName === appPackage);
  if (!pkg) throw Error('Package is not installed: ' + appPackage);
  if (pkg.splits?.length) throw Error('Clean launch of split APKs requires noReset=true or a standalone APK');
  const file = pkg.baseApk;
  if (
    typeof file !== 'string' ||
    !file.startsWith('/data/app/') ||
    file.includes('..') ||
    !file.endsWith('/base.apk')
  ) {
    throw Error('Unexpected installed APK path');
  }
  return join(dirname(socketPath(apksimInstance)), file);
}

export async function launch(opts: LaunchOptions, env?: Record<string, string>, connected?: () => boolean) {
  const instance = opts.apksimInstance;
  let target = appOptions(opts);
  if (opts.apksimWebViewRunner) {
    if (
      !connected ||
      opts.autoLaunch === false ||
      opts.appActivity ||
      opts.fullReset ||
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
    if (opts.fullReset && !opts.app) throw Error('fullReset requires a standalone APK');
    // --fresh also wipes unrelated packages. Isolate clean sessions instead.
    if (opts.noReset === false || opts.fullReset) {
      if (!target.app) {
        target = {app: await installedApk(opts), appActivity: target.appActivity, profile: target.profile};
      }
      const root = dirname(dirname(path));
      await mkdir(root, {recursive: true});
      temp = await mkdtemp(join(root, 'clean-'));
      path = socketPath(basename(temp));
    }
    const sim = await createSim(temp ? basename(temp) : instance);
    const isInstalled = async (appId: string) => (await sim.listPackages()).includes(appId);
    const open = (options: StartAppOptions) => start(sim, path, {...options, env}, connected);
    let stop: (() => Promise<void>) | undefined;
    if (opts.autoLaunch === false) {
      if (!opts.appPackage) throw Error('autoLaunch=false requires appPackage');
      await ensureStopped(path);
      if (target.app) await sim.install(target.app);
      if (!(await isInstalled(opts.appPackage))) throw Error('Package is not installed: ' + opts.appPackage);
    } else {
      stop = await open(target);
    }
    // activateApp starts the package launcher, independent of the initial activity.
    return {
      path,
      isInstalled,
      async terminate() {
        await stop?.();
        stop = undefined;
      },
      async restart() {
        await this.terminate();
        stop = await open(
          opts.appPackage
            ? {appPackage: opts.appPackage, profile: target.profile}
            : {...target, appActivity: undefined},
        );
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

async function ensureStopped(path: string) {
  try {
    await request(path, 'ping');
    throw Error('Instance already running. Attach without app or appPackage');
  } catch (err) {
    if (!['ENOENT', 'ECONNREFUSED'].includes((err as NodeJS.ErrnoException).code ?? '')) throw err;
  }
}

async function start(sim: ApkSim, path: string, options: StartAppOptions, connected?: () => boolean) {
  await ensureStopped(path);
  let diagnostic = '';
  const onStderrLine = (line: string) => {
    diagnostic = (diagnostic + line + '\n').slice(-1000);
  };
  const run = connected
    ? await sim.startInstrumentation({
        component: WEBVIEW_RUNNER,
        extras: {appPackage: options.appPackage!},
        env: options.env,
        onStderrLine,
      })
    : await sim.startApp({...options, onStderrLine});
  const stop = async (graceful = false) => {
    if (graceful && run.process.isRunning) {
      // Instrumentation finishes when deleteSession closes the WebView bridge.
      if (!connected) await request(path, 'quit', LAUNCH_COMMAND_TIMEOUT_MS).catch(() => {});
      await Promise.race([run.exited, wait(LAUNCH_COMMAND_TIMEOUT_MS, null, {ref: false})]);
    }
    await run.stop();
  };
  try {
    const deadline = performance.now() + LAUNCH_TIMEOUT_MS;
    while (performance.now() < deadline) {
      if (!run.process.isRunning) break;
      if (connected) {
        if (connected()) return () => stop(true);
        await wait(50);
        continue;
      }
      const dump = await request(path, 'dump-views', LAUNCH_COMMAND_TIMEOUT_MS).catch(() => null);
      if (dump && JSON.parse(dump.toString()).windows.some((w: {root?: object}) => w.root))
        return () => stop(true);
      await wait(40);
    }
    let reason = 'Launch timed out';
    if (!run.process.isRunning) {
      const {code, signal} = await run.exited;
      reason = 'Launch failed (' + (signal ?? 'exit code ' + code) + ')';
    }
    throw Error([reason, diagnostic.trim()].filter(Boolean).join(': '));
  } catch (err) {
    await stop();
    throw err;
  }
}
