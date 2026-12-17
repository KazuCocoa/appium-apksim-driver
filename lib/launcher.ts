import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as wait} from 'node:timers/promises';

// Temporary until @appium/apksim supports startApp and per-launch env (appium-android#254).
export type StartAppOptions = {
  appActivity?: string;
  profile?: string;
  env?: Record<string, string>;
} & ({app: string; appPackage?: never} | {appPackage: string; app?: never});

export function launchArgs(instance: string, options: StartAppOptions, runner: boolean) {
  const {app, appPackage, appActivity, profile} = options;
  const args = ['--no-metrics', 'apksim', '--'];
  if (runner) {
    if (!appPackage) throw Error('WebView runner requires appPackage');
    return [
      ...args,
      'am',
      '--instance',
      instance,
      'instrument',
      '-w',
      '-r',
      '-e',
      'appPackage',
      appPackage,
      'io.appium.apksim.test/io.appium.apksim.WebViewRunner',
    ];
  }
  if (app !== undefined) args.push(app);
  else args.push('run', appPackage);
  args.push('--instance', instance, '--headless');
  if (appActivity) args.push('--activity', appActivity);
  if (profile) args.push('--profile', profile);
  return args;
}

// The CLI can exit before its VM. Keep cleanup scoped to the detached process group.
async function terminateGroup(pid: number) {
  try {
    process.kill(-pid, 'SIGTERM');
    for (let i = 0; i < 20; i++) {
      process.kill(-pid, 0);
      await wait(50);
    }
    process.kill(-pid, 'SIGKILL');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ESRCH') throw err;
  }
}

export async function startApp(instance: string, options: StartAppOptions, runner: boolean) {
  const child = spawn(process.env.ANDROID_CLI ?? 'android', launchArgs(instance, options, runner), {
    env: {...process.env, ...options.env, ANDROID_CLI_APKSIM: '1'},
    detached: true,
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let diagnostic = '';
  child.stderr.setEncoding('utf8').on('data', (data) => {
    diagnostic = (diagnostic + data).slice(-1000);
  });
  child.once('error', (err) => {
    diagnostic = err.message;
  });
  const exited = new Promise<void>((resolve) => child.once('close', () => resolve()));
  await once(child, 'spawn');
  const pid = child.pid;
  let stopping: Promise<void> | undefined;
  async function stop() {
    if (pid) await (stopping ??= terminateGroup(pid));
    await exited;
  }
  child.once('exit', () => {
    // A detached descendant can keep stderr open after the CLI exits.
    const drain = setTimeout(() => child.stderr.destroy(), 1000);
    child.once('close', () => clearTimeout(drain));
    // A later explicit stop still reports any cleanup error.
    void stop().catch(() => {});
  });
  return {
    get isRunning() {
      return !!pid && child.exitCode === null && child.signalCode === null;
    },
    get diagnostic() {
      return diagnostic;
    },
    exited,
    stop,
  };
}
