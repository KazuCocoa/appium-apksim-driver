import {posix} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';

import {ApkSimArgumentError} from '@appium/apksim';
import * as api from 'appium/driver.js';
import {PNG} from 'pngjs';

import {
  DEFAULT_APP_WAIT_MS,
  EDITOR_FOCUS_TIMEOUT_MS,
  ELEMENT_KEY,
  EXECUTE_METHOD_MAP,
  MAX_ACTION_DURATION_MS,
  MAX_ELEMENT_REFERENCES,
  NATIVE_CONTEXT,
  NATIVE_STRATEGIES,
  POLL_INTERVAL_MS,
  SPECIAL_KEYS,
  WEBVIEW_PREFIX,
} from './constants.js';
import {openBridge, findWeb, webStrategies, webCommands} from './webview.js';
import {DeviceDriver} from './device.js';
import {launch} from './launch.js';
import {request, socketPath} from './socket.js';
import {focusedWindow, snapshot, serialize, locate, attribute} from './source.js';
import type {Item, Tree} from './source.js';
import type {LaunchOptions} from './launch.js';

interface Step {
  type: string;
  origin?: string | Record<string, string>;
  button?: number;
  value?: string;
  duration?: number;
  x?: number;
  y?: number;
}
export interface Source {
  type: string;
  parameters?: {pointerType?: string};
  actions: Step[];
}
type Point = {x: number; y: number; duration: number};

const {errors} = api;
type ElementRef = Record<typeof ELEMENT_KEY, string>;
function identity({view, inList}: Item) {
  const values = [view.class, view.resourceId, view.id, view.testTag, view.virtualId, view.desc];
  if (inList && view.class !== 'android.widget.EditText') values.push(view.text);
  return JSON.stringify(values);
}

export class ApkSimDriver extends DeviceDriver {
  locatorStrategies = NATIVE_STRATEGIES;
  path!: string;
  bridge?: Awaited<ReturnType<typeof openBridge>>;
  nextId = 0;

  static executeMethodMap = EXECUTE_METHOD_MAP;

  settings = new api.DeviceSettings({enableMultiWindows: false}, async (name, value) => {
    if (name === 'enableMultiWindows') {
      if (typeof value !== 'boolean')
        throw new errors.InvalidArgumentError('Expected boolean enableMultiWindows');
      this.lastDump = undefined;
    }
  });

  async createSession(...args: Parameters<DeviceDriver['createSession']>) {
    const session = await super.createSession(...args);
    try {
      if (this.opts.app || this.opts.appPackage) {
        this.assertFeatureEnabled('apksim_launch');
        const {appWaitDuration, appWaitActivity, appWaitPackage, apksimWebViewRunner} = this.opts;
        if (appWaitDuration != null && (!Number.isSafeInteger(appWaitDuration) || appWaitDuration < 0))
          throw new errors.InvalidArgumentError('Expected non-negative integer appWaitDuration');
        if (apksimWebViewRunner && (appWaitActivity || appWaitPackage || appWaitDuration != null))
          throw new errors.InvalidArgumentError('Activity waits require a native session');
        if (this.opts.apksimWebView || this.opts.apksimWebViewRunner) this.bridge = await openBridge();
        this.process = await launch(
          this.opts as LaunchOptions,
          this.bridge?.env,
          this.opts.apksimWebViewRunner ? () => !!this.bridge?.connected : undefined,
        );
        this.path = this.process.path;
        if (this.opts.apksimWebViewRunner) {
          this.packageName = this.opts.appPackage;
          this.context = WEBVIEW_PREFIX + this.packageName;
          this.locatorStrategies = webStrategies;
          return session;
        }
        if (this.opts.autoLaunch === false) {
          this.packageName = this.opts.appPackage;
          return session;
        }
        await this.configureEnvironment();
        const focusedPackage = await this.waitForActivity();
        this.packageName = this.opts.appPackage ?? focusedPackage;
      } else if (
        this.opts.appActivity ||
        this.opts.appWaitActivity ||
        this.opts.appWaitPackage ||
        this.opts.appWaitDuration != null ||
        this.opts.autoLaunch === false ||
        this.opts.fullReset ||
        this.opts.apksimWebViewRunner ||
        this.opts.apksimWebView ||
        this.opts.apksimProfile ||
        this.opts.apksimSensorPose ||
        this.opts.apksimNightMode != null
      ) {
        throw new errors.InvalidArgumentError('Launch options require a managed session');
      } else {
        this.path = socketPath(this.opts.apksimInstance);
      }
      if ((await this.command('ping')).toString().trim() !== 'pong')
        throw new errors.SessionNotCreatedError('Unexpected apksim response');
      return session;
    } catch (err) {
      await this.deleteSession(session[0]);
      if (err instanceof errors.InvalidArgumentError || err instanceof errors.SessionNotCreatedError) {
        throw err;
      }
      if (err instanceof ApkSimArgumentError) throw new errors.InvalidArgumentError(err.message, err);
      const cause = err as Error;
      throw new errors.SessionNotCreatedError('Cannot connect to apksim: ' + cause.message, cause);
    }
  }

  async deleteSession(id?: string) {
    this.bridge?.close();
    this.bridge = undefined;
    this.context = NATIVE_CONTEXT;
    this.locatorStrategies = NATIVE_STRATEGIES;
    this.resetElements();
    try {
      await this.process?.stop();
    } finally {
      this.process = this.packageName = this.lastLogLines = undefined;
      await super.deleteSession(id);
    }
  }

  command(line: string) {
    if (this.opts.apksimWebViewRunner)
      throw new errors.UnsupportedOperationError('No native socket in instrumentation mode');
    return request(this.path, line);
  }

  async tree(): Promise<Tree> {
    // Always query the simulator. Reuse parsing only for byte-identical snapshots.
    const dump = await this.command('dump-views');
    if (this.lastDump?.equals(dump)) return this.lastTree!;
    const tree = snapshot(JSON.parse(dump.toString()), this.settings.getSettings().enableMultiWindows);
    this.lastDump = dump;
    this.packageName ??= tree.packageName;
    this.lastTree = tree;
    return tree;
  }

  async webElement(command: keyof typeof webCommands, id: string, arg?: unknown) {
    return this.execute(webCommands[command], [{[ELEMENT_KEY]: id}, arg]);
  }

  async getName(id: string) {
    if (this.context !== NATIVE_CONTEXT) return this.webElement('getName', id);
    return (await this.current(id)).cls;
  }

  async getContexts() {
    if (this.opts.apksimWebViewRunner) return this.bridge?.connected ? [this.context] : [];
    const names = [NATIVE_CONTEXT];
    if (this.bridge?.connected) names.push(WEBVIEW_PREFIX + (await this.getCurrentPackage()));
    return names;
  }

  async getCurrentContext() {
    return this.context;
  }

  async setContext(name: string | null) {
    name ??= NATIVE_CONTEXT;
    if (name === NATIVE_CONTEXT) {
      if (this.opts.apksimWebViewRunner) throw new errors.NoSuchContextError();
    } else if (!(await this.getContexts()).includes(name)) {
      throw new errors.NoSuchContextError();
    }
    this.context = name;
    this.locatorStrategies = name === NATIVE_CONTEXT ? NATIVE_STRATEGIES : webStrategies;
  }

  async execute(script: string | Function, args: unknown[] = []) {
    if (this.context !== NATIVE_CONTEXT) return this.bridge!.run(script, args);
    if (typeof script !== 'string' || !script.startsWith('mobile:')) throw new errors.NotImplementedError();
    // appium_lib_core omits the space after the prefix.
    return this.executeMethod('mobile: ' + script.slice('mobile:'.length).trim(), args);
  }

  async title() {
    return this.execute('return document.title');
  }

  async getUrl() {
    return this.execute('return location.href');
  }

  async getWindowRect() {
    const {width, height} = JSON.parse((await this.command('display')).toString());
    return {x: 0, y: 0, width, height};
  }

  async getPageSource() {
    if (this.context !== NATIVE_CONTEXT) return this.execute('return document.documentElement.outerHTML');
    const tree = await this.tree();
    return (tree.xml ??= serialize(tree.root));
  }

  resolve(tree: Tree, id: string) {
    const ref = this.refs.get(id);
    const item = ref && tree.all.find((item) => item.path === ref.path);
    if (!item || identity(item) !== ref.identity) {
      if (ref) this.idsByPath.delete(ref.path);
      this.refs.delete(id);
      throw new errors.StaleElementReferenceError();
    }
    return item;
  }

  async findElOrEls(strategy: string, selector: string, many: false, context?: string): Promise<ElementRef>;
  async findElOrEls(strategy: string, selector: string, many: true, context?: string): Promise<ElementRef[]>;
  async findElOrEls(
    strategy: string,
    selector: string,
    many: boolean,
    context?: string,
  ): Promise<ElementRef | ElementRef[]>;
  async findElOrEls(
    strategy: string,
    selector: string,
    many: boolean,
    context?: string,
  ): Promise<ElementRef | ElementRef[]> {
    const deadline = performance.now() + (this.implicitWaitMs ?? 0);
    let nodes;
    for (;;) {
      if (this.context === NATIVE_CONTEXT) {
        const tree = await this.tree();
        nodes = locate(tree, strategy, selector, context ? this.resolve(tree, context) : undefined);
      } else {
        nodes = await findWeb(this.bridge!, strategy, selector, context ? {[ELEMENT_KEY]: context} : null);
      }
      const remaining = deadline - performance.now();
      if (nodes.length || !(remaining > 0)) break;
      await wait(Math.min(POLL_INTERVAL_MS, remaining));
    }
    if (this.context !== NATIVE_CONTEXT) {
      if (!many && !nodes.length) throw new errors.NoSuchElementError();
      return many ? nodes : nodes[0];
    }
    return many ? this.references(nodes) : this.reference(nodes[0]);
  }

  private reference(node?: Item) {
    if (!node) throw new errors.NoSuchElementError();
    return this.references([node])[0];
  }

  private references(nodes: Item[]) {
    const results = nodes.map((node) => {
      const signature = identity(node);
      const previous = this.idsByPath.get(node.path);
      if (previous && this.refs.get(previous)?.identity === signature) return {[ELEMENT_KEY]: previous};
      if (previous) this.refs.delete(previous);
      const id = String(++this.nextId);
      this.idsByPath.set(node.path, id);
      this.refs.set(id, {path: node.path, identity: signature});
      return {[ELEMENT_KEY]: id};
    });

    // An existing ID might occur late in the response. Evict only after collecting all IDs.
    if (this.refs.size > MAX_ELEMENT_REFERENCES) {
      const keep = new Set(results.map((ref) => ref[ELEMENT_KEY]));
      for (const [id, ref] of this.refs) {
        if (this.refs.size <= Math.max(MAX_ELEMENT_REFERENCES, keep.size)) break;
        if (keep.has(id)) continue;
        this.idsByPath.delete(ref.path);
        this.refs.delete(id);
      }
    }
    return results;
  }

  async active(): Promise<ElementRef> {
    if (this.context !== NATIVE_CONTEXT) return this.execute('return document.activeElement');
    const tree = await this.tree();
    return this.reference(
      tree.all.find(
        (item) =>
          item.view.focused &&
          item.view.hasWindowFocus !== false &&
          (item.path === tree.activePath || item.path.startsWith(tree.activePath + '.')),
      ),
    );
  }

  async back() {
    if (this.context !== NATIVE_CONTEXT) return this.execute('history.back()');
    await this.command('back');
  }

  private async windowInfo() {
    // Window titles use the same component names as dump-views. The activity
    // field may abbreviate the class, so preserve the title's spelling.
    const active = focusedWindow(JSON.parse((await this.command('windows')).toString()));
    if (active?.title?.includes('/')) {
      const [packageName, activity] = active.title.split('/');
      return {packageName, activity};
    }
    return this.tree();
  }

  async waitForActivity() {
    const {
      appActivity,
      appPackage,
      appWaitPackage = appPackage,
      appWaitActivity = appActivity,
      appWaitDuration = DEFAULT_APP_WAIT_MS,
    } = this.opts;
    const deadline = performance.now() + appWaitDuration;
    const patterns = appWaitActivity?.split(',').map((name) => name.trim());
    for (;;) {
      const {packageName, activity} = await this.windowInfo();
      const full = activity?.startsWith('.') ? packageName + activity : activity;
      const packageReady = !appWaitPackage || packageName === appWaitPackage;
      const activityReady =
        !patterns ||
        (full &&
          patterns.some((pattern) =>
            posix.matchesGlob(full, pattern.startsWith('.') ? packageName + pattern : pattern),
          ));
      if (packageReady && activityReady) return packageName;
      const remaining = deadline - performance.now();
      if (remaining <= 0) {
        const expected = `${appWaitPackage ?? '*'}/${appWaitActivity ?? '*'}`;
        throw new errors.TimeoutError(
          `Timed out waiting for ${expected}. Last window was ${packageName}/${activity}`,
        );
      }
      await wait(Math.min(POLL_INTERVAL_MS, remaining));
    }
  }

  async getCurrentPackage() {
    if (this.opts.apksimWebViewRunner) return this.packageName!;
    return (await this.windowInfo()).packageName;
  }

  async getCurrentActivity() {
    const {packageName, activity} = await this.windowInfo();
    if (packageName && activity?.startsWith(packageName + '.')) return activity.slice(packageName.length);
    return activity ?? null;
  }

  async current(id: string) {
    return this.resolve(await this.tree(), id);
  }

  async getText(id: string) {
    if (this.context !== NATIVE_CONTEXT) return this.webElement('getText', id);
    return attribute(await this.current(id), 'text');
  }

  async getAttribute(name: string, id: string) {
    if (this.context !== NATIVE_CONTEXT) return this.webElement('getAttribute', id, name);
    return attribute(await this.current(id), name);
  }

  async elementDisplayed(id: string) {
    if (this.context !== NATIVE_CONTEXT) return this.webElement('elementDisplayed', id);
    try {
      await this.current(id);
      return true;
    } catch (err) {
      if (err instanceof errors.StaleElementReferenceError) return false;
      throw err;
    }
  }

  async elementSelected(id: string) {
    if (this.context !== NATIVE_CONTEXT) return this.webElement('elementSelected', id);
    return !!(await this.current(id)).view.selected;
  }

  async elementEnabled(id: string) {
    if (this.context !== NATIVE_CONTEXT) return this.webElement('elementEnabled', id);
    return !!(await this.current(id)).view.enabled;
  }

  async getElementScreenshot(id: string) {
    if (this.context !== NATIVE_CONTEXT) throw new errors.NotImplementedError();
    const {x: left, y: top, width, height} = await this.getElementRect(id);
    const image = PNG.sync.read(await this.command('screenshot'));
    const crop = new PNG({width, height});
    PNG.bitblt(image, crop, left, top, width, height, 0, 0);
    return PNG.sync.write(crop).toString('base64');
  }

  async getElementRect(id: string) {
    if (this.context !== NATIVE_CONTEXT) return this.webElement('getElementRect', id);
    const bounds = (await this.current(id)).bounds;
    if (!bounds) throw new errors.ElementNotInteractableError();
    const [x, y, right, bottom] = bounds;
    return {x, y, width: right - x, height: bottom - y};
  }

  async click(id: string) {
    if (this.context !== NATIVE_CONTEXT) return this.webElement('click', id);
    await this.tap(await this.current(id));
  }

  async focusEditor(id: string) {
    const item = await this.current(id);
    const {view} = item;
    if (!view.enabled || view.class !== 'android.widget.EditText')
      throw new errors.ElementNotInteractableError();
    if (!view.focused) await this.tap(item);
    const deadline = performance.now() + EDITOR_FOCUS_TIMEOUT_MS;
    do {
      const ime = JSON.parse((await this.command('input ime')).toString());
      // In Compose the host may report "none" until the first commitText.
      const active =
        (ime.connection && ime.connection !== 'none') || ime.lastStartInput?.includes('connection=true');
      if (active) {
        const current = (await this.current(id)).view;
        if (current.focused) return current;
      }
      await wait(30);
    } while (performance.now() < deadline);
    throw new errors.ElementNotInteractableError('No input connection for the requested field');
  }

  async setValue(text: string | string[] | null, id: string) {
    const value = Array.isArray(text) ? text.join('') : text;
    if (this.context !== NATIVE_CONTEXT) {
      if (!(await this.webElement('value', id, value))) throw new errors.ElementNotInteractableError();
      return;
    }
    await this.focusEditor(id);
    await this.command('input text ' + JSON.stringify(value));
  }

  async clear(id: string) {
    if (this.context !== NATIVE_CONTEXT) return this.setValue(null, id);
    const editor = await this.focusEditor(id);
    const length = editor.text?.length ?? 0;
    if (length) await this.command('input delete ' + length + ' ' + length);
  }

  async performActions(actions: Source[]) {
    const source = Array.isArray(actions) && actions.length === 1 ? actions[0] : undefined;
    if (!source || !Array.isArray(source.actions) || source.actions.some((step) => !step?.type))
      throw new errors.InvalidArgumentError('Expected one input source with valid actions');
    if (source.type === 'key') {
      for (const command of keyCommands(source.actions)) await this.command(command);
      return;
    }
    if (source.type !== 'pointer' || source.parameters?.pointerType !== 'touch' || !source.actions.length)
      throw new errors.InvalidArgumentError('Expected a touch or key source');
    const gestures: Array<number | {touch: ReturnType<typeof parseTouch>; refresh?: Step[]}> = [];
    let steps: Step[] = [];
    for (const step of source.actions) {
      if (!steps.length && step.type === 'pause') {
        gestures.push(durationOf(step));
        continue;
      }
      steps.push(step);
      if (step.type === 'pointerUp') {
        // Validate the entire sequence before dispatch. A preceding gesture or pause
        // may change an element's position or invalidate its reference.
        const touch = await this.resolveTouch(source, steps);
        const refresh = gestures.length && steps.some(elementMove) ? steps : undefined;
        gestures.push({touch, refresh});
        steps = [];
      }
    }
    if (steps.length) throw new errors.InvalidArgumentError('Incomplete touch gesture');
    for (const gesture of gestures) {
      if (typeof gesture === 'number') await wait(gesture);
      else {
        const {touch, refresh} = gesture;
        await this.touch(refresh ? await this.resolveTouch(source, refresh) : touch);
      }
    }
  }

  private async resolveTouch(source: Source, steps: Step[]) {
    const actions = [];
    for (const step of steps) {
      if (!elementMove(step)) {
        actions.push(step);
        continue;
      }
      if (this.context !== NATIVE_CONTEXT) throw new errors.UnsupportedOperationError();
      const rect = await this.getElementRect(step.origin[ELEMENT_KEY]);
      actions.push({
        ...step,
        origin: 'viewport',
        x: Math.floor(rect.x + rect.width / 2) + (step.x ?? 0),
        y: Math.floor(rect.y + rect.height / 2) + (step.y ?? 0),
      });
    }
    return parseTouch([{...source, actions}]);
  }

  async touch({start, path}: ReturnType<typeof parseTouch>) {
    if (start.duration) await wait(start.duration);
    if (!path.length) {
      await this.command(`input tap ${start.x} ${start.y}`);
      return;
    }
    const [end] = path;
    if (path.length === 1 && typeof end !== 'number' && end.duration) {
      await this.command(['input swipe', start.x, start.y, end.x, end.y, end.duration].join(' '));
      return;
    }
    await this.command(`input down ${start.x} ${start.y}`);
    let current = start;
    try {
      for (const step of path) {
        if (typeof step === 'number') {
          await wait(step);
          continue;
        }
        const begin = performance.now();
        let progress;
        do {
          if (step.duration) await wait(16);
          progress = step.duration ? Math.min(1, (performance.now() - begin) / step.duration) : 1;
          const x = Math.round(current.x + (step.x - current.x) * progress);
          const y = Math.round(current.y + (step.y - current.y) * progress);
          await this.command(`input move ${x} ${y}`);
        } while (progress < 1);
        current = step;
      }
      await this.command(`input up ${current.x} ${current.y}`);
    } catch (error) {
      await this.command(`input cancel ${current.x} ${current.y}`).catch(() => {});
      throw error;
    }
  }

  async releaseActions() {
    // All supported sequences include their own release.
  }

  async getScreenshot() {
    return (await this.command('screenshot')).toString('base64');
  }
}

function elementMove(step: Step): step is Step & {origin: Record<string, string>} {
  return step.type === 'pointerMove' && typeof step.origin === 'object' && !!step.origin?.[ELEMENT_KEY];
}

function durationOf(step: Step) {
  const duration = step.duration ?? 0;
  if (!Number.isInteger(duration) || duration < 0 || duration > MAX_ACTION_DURATION_MS)
    throw new errors.InvalidArgumentError(`Expected a duration of 0–${MAX_ACTION_DURATION_MS} ms`);
  return duration;
}

function moveTo(step: Step, previous?: Point): Point {
  const {origin = 'viewport', x, y} = step;
  if (
    step.type !== 'pointerMove' ||
    typeof x !== 'number' ||
    !Number.isSafeInteger(x) ||
    typeof y !== 'number' ||
    !Number.isSafeInteger(y)
  )
    throw new errors.InvalidArgumentError('Expected a viewport move or an offset from a previous move');
  const base = origin === 'viewport' ? {x: 0, y: 0} : origin === 'pointer' ? previous : undefined;
  if (!base) throw new errors.InvalidArgumentError('Relative touch moves require a previous position');
  const left = base.x + x;
  const top = base.y + y;
  if (![left, top].every((v) => Number.isSafeInteger(v) && v >= 0))
    throw new errors.InvalidArgumentError('Invalid touch coordinates');
  return {x: left, y: top, duration: durationOf(step)};
}

/** Resolve relative moves and validate the entire gesture before sending a touch. */
export function parseTouch(actions: Source[]) {
  const [source] = actions;
  const steps = source?.actions ?? [];
  const [first, down] = steps;
  const up = steps.at(-1);
  if (
    actions.length !== 1 ||
    source?.type !== 'pointer' ||
    source.parameters?.pointerType !== 'touch' ||
    down?.type !== 'pointerDown' ||
    down.button !== 0 ||
    up?.type !== 'pointerUp' ||
    up.button !== 0
  )
    throw new errors.InvalidArgumentError('Expected one complete touch gesture');
  const start = moveTo(first);
  const path: (Point | number)[] = [];
  let current = start;
  for (const step of steps.slice(2, -1)) {
    if (step.type === 'pause') {
      path.push(durationOf(step));
    } else {
      current = moveTo(step, current);
      path.push(current);
    }
  }
  return {start, path};
}

// Validate the entire sequence before sending any input. Keys cannot be held
// across commands, and modifiers are not silently converted to literal text.
function keyCommands(steps: Step[]) {
  const commands = [];
  for (let i = 0; i < steps.length; i += 2) {
    const down = steps[i],
      up = steps[i + 1];
    const value = down?.value;
    if (
      down?.type !== 'keyDown' ||
      up?.type !== 'keyUp' ||
      typeof value !== 'string' ||
      [...value].length !== 1 ||
      value !== up.value
    ) {
      throw new errors.InvalidArgumentError('Expected paired keyDown and keyUp actions');
    }
    if (SPECIAL_KEYS.has(value)) commands.push('input key ' + SPECIAL_KEYS.get(value));
    else if (value >= '\uE000' && value <= '\uF8FF')
      throw new errors.InvalidArgumentError('Unsupported special key');
    else commands.push('input text ' + JSON.stringify(value));
  }
  return commands;
}
