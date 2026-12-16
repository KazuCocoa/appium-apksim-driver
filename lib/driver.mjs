import {setTimeout as wait} from 'node:timers/promises';

import api from 'appium/driver.js';
import support from 'appium/support.js';

import {openBridge, findWeb, webStrategies, webCommands} from './webview.mjs';
import {launch} from './launch.mjs';
import {request, socketPath} from './socket.mjs';
import {snapshot, serialize, locate, attribute} from './source.mjs';
const {BaseDriver, errors} = api;
const nativeStrategies = ['id', 'class name', 'accessibility id', 'xpath'];
const key = 'element-6066-11e4-a52e-4f735466cecf';
function identity({view, inList}) {
  const values = [view.class, view.resourceId, view.id, view.virtualId, view.desc];
  if (inList && view.class !== 'android.widget.EditText') values.push(view.text);
  return JSON.stringify(values);
}

export class ApkSimDriver extends BaseDriver {
  locatorStrategies = nativeStrategies;
  refs = new Map();
  nextId = 0;

  static newMethodMap = {
    '/session/:sessionId/appium/device/current_package': {GET: {command: 'getCurrentPackage'}},
    '/session/:sessionId/appium/device/current_activity': {GET: {command: 'getCurrentActivity'}},
  };

  desiredCapConstraints = {
    apksimInstance: {presence: true, isString: true},
    appPackage: {isString: true},
    apksimWebView: {isBoolean: true},
  };
  settings = new api.DeviceSettings({enableMultiWindows: false}, async (name, value) => {
    if (name === 'enableMultiWindows') {
      if (typeof value !== 'boolean') throw new errors.InvalidArgumentError('Expected boolean enableMultiWindows');
      this.lastDump = undefined;
    }
  });

  async createSession(...args) {
    const session = await super.createSession(...args);
    try {
      this.path = socketPath(this.opts.apksimInstance);
      if (this.opts.app || this.opts.appPackage) {
        this.assertFeatureEnabled('apksim_launch');
        if (this.opts.fullReset) throw Error('fullReset is unsupported');
        if (this.opts.apksimWebView) this.bridge = await openBridge();
        ({path: this.path, stop: this.stop} = await launch(this.opts, this.bridge?.env));
      } else if (this.opts.apksimWebView) {
        throw Error('apksimWebView requires a managed session');
      }
      if ((await this.command('ping')).toString().trim() !== 'pong') throw Error('Unexpected apksim response');
      if (this.opts.appPackage && this.opts.appPackage !== await this.getCurrentPackage()) {
        throw Error('Launched package does not match appPackage');
      }
      return session;
    } catch (err) {
      await this.deleteSession(session[0]);
      throw new errors.SessionNotCreatedError('Cannot connect to apksim: ' + err.message);
    }
  }

  async deleteSession(id) {
    this.bridge?.close();
    this.bridge = undefined;
    this.context = 'NATIVE_APP';
    this.locatorStrategies = nativeStrategies;
    this.refs.clear();
    this.lastDump = undefined;
    this.lastTree = undefined;
    try {
      await this.stop?.();
    } finally {
      this.stop = undefined;
      await super.deleteSession(id);
    }
  }

  command(line) {
    return request(this.path, line);
  }

  async tree() {
    // Always query the simulator. Reuse parsing only for byte-identical snapshots.
    const dump = await this.command('dump-views');
    if (this.lastDump?.equals(dump)) return this.lastTree;
    const tree = snapshot(JSON.parse(dump), this.settings.getSettings().enableMultiWindows);
    this.lastDump = dump;
    this.lastTree = tree;
    return tree;
  }

  context = 'NATIVE_APP';

  async webElement(command, id, arg) {
    return this.execute(webCommands[command], [{[key]: id}, arg]);
  }

  async getName(id) {
    if (this.context !== 'NATIVE_APP') return this.webElement('getName', id);
    return (await this.current(id)).cls;
  }

  async getContexts() {
    const names = ['NATIVE_APP'];
    if (this.bridge?.connected) names.push('WEBVIEW_' + await this.getCurrentPackage());
    return names;
  }

  async getCurrentContext() {
    return this.context;
  }

  async setContext(name) {
    name ??= 'NATIVE_APP';
    if (!(await this.getContexts()).includes(name)) throw new errors.NoSuchContextError();
    this.context = name;
    this.locatorStrategies = name === 'NATIVE_APP' ? nativeStrategies : webStrategies;
  }

  async execute(script, args) {
    if (this.context === 'NATIVE_APP') throw new errors.NotImplementedError();
    return this.bridge.run(script, args);
  }

  async title() {
    return this.execute('return document.title');
  }

  async getUrl() {
    return this.execute('return location.href');
  }

  async getWindowRect() {
    const {width, height} = JSON.parse(await this.command('display'));
    return {x: 0, y: 0, width, height};
  }

  async getPageSource() {
    if (this.context !== 'NATIVE_APP') return this.execute('return document.documentElement.outerHTML');
    const tree = await this.tree();
    return (tree.xml ??= serialize(tree.root));
  }

  resolve(tree, id) {
    const ref = this.refs.get(id);
    const item = ref && tree.all.find((item) => item.path === ref.path);
    if (!item || identity(item) !== ref.identity) throw new errors.StaleElementReferenceError();
    return item;
  }

  async findElOrEls(strategy, selector, many, context) {
    const deadline = performance.now() + this.implicitWaitMs;
    let nodes;
    for (;;) {
      if (this.context === 'NATIVE_APP') {
        const tree = await this.tree();
        nodes = locate(tree, strategy, selector, context ? this.resolve(tree, context) : undefined);
      } else {
        nodes = await findWeb(this.bridge, strategy, selector, context ? {[key]: context} : null);
      }
      const remaining = deadline - performance.now();
      if (nodes.length || !(remaining > 0)) break;
      await wait(Math.min(100, remaining));
    }
    if (this.context !== 'NATIVE_APP') {
      if (!many && !nodes.length) throw new errors.NoSuchElementError();
      return many ? nodes : nodes[0];
    }
    return many ? nodes.map((node) => this.reference(node)) : this.reference(nodes[0]);
  }

  reference(node) {
    if (!node) throw new errors.NoSuchElementError();
    const id = String(++this.nextId);
    if (this.refs.size >= 1000) this.refs.delete(this.refs.keys().next().value);
    this.refs.set(id, {path: node.path, identity: identity(node)});
    return {[key]: id};
  }

  async active() {
    if (this.context !== 'NATIVE_APP') return this.execute('return document.activeElement');
    return this.reference((await this.tree()).all.find((item) => item.view.focused && item.view.hasWindowFocus !== false));
  }

  async back() {
    if (this.context !== 'NATIVE_APP') return this.execute('history.back()');
    await this.command('back');
  }

  async getCurrentPackage() {
    return (await this.tree()).packageName;
  }

  async getCurrentActivity() {
    return (await this.tree()).activity ?? null;
  }

  async current(id) {
    return this.resolve(await this.tree(), id);
  }

  async getText(id) {
    if (this.context !== 'NATIVE_APP') return this.webElement('getText', id);
    return attribute(await this.current(id), 'text');
  }

  async getAttribute(name, id) {
    if (this.context !== 'NATIVE_APP') return this.webElement('getAttribute', id, name);
    return attribute(await this.current(id), name);
  }

  async elementDisplayed(id) {
    if (this.context !== 'NATIVE_APP') return this.webElement('elementDisplayed', id);
    try {
      await this.current(id);
      return true;
    } catch (err) {
      if (err instanceof errors.StaleElementReferenceError) return false;
      throw err;
    }
  }

  async elementSelected(id) {
    if (this.context !== 'NATIVE_APP') return this.webElement('elementSelected', id);
    return !!(await this.current(id)).view.selected;
  }

  async elementEnabled(id) {
    if (this.context !== 'NATIVE_APP') return this.webElement('elementEnabled', id);
    return !!(await this.current(id)).view.enabled;
  }

  async getElementScreenshot(id) {
    if (this.context !== 'NATIVE_APP') throw new errors.NotImplementedError();
    const {x: left, y: top, width, height} = await this.getElementRect(id);
    return support.imageUtil.cropBase64Image(await this.getScreenshot(), {left, top, width, height});
  }

  async getElementRect(id) {
    if (this.context !== 'NATIVE_APP') return this.webElement('getElementRect', id);
    const [x, y, right, bottom] = (await this.current(id)).bounds;
    return {x, y, width: right - x, height: bottom - y};
  }

  async click(id) {
    if (this.context !== 'NATIVE_APP') return this.webElement('click', id);
    const {view, bounds} = await this.current(id);
    const [l, t, r, b] = bounds ?? [];
    if (!view.enabled || !(r > l && b > t)) throw new errors.ElementNotInteractableError();
    await this.command('input tap ' + Math.floor((l + r) / 2) + ' ' + Math.floor((t + b) / 2));
  }

  async focusEditor(id) {
    const {view} = await this.current(id);
    if (!view.enabled || view.class !== 'android.widget.EditText') throw new errors.ElementNotInteractableError();
    if (!view.focused) await this.click(id);
    const deadline = performance.now() + 4000;
    do {
      const ime = JSON.parse(await this.command('input ime'));
      // In Compose the host may report "none" until the first commitText.
      const active = (ime.connection && ime.connection !== 'none') || ime.lastStartInput?.includes('connection=true');
      if (active) {
        const current = (await this.current(id)).view;
        if (current.focused) return current;
      }
      await wait(30);
    } while (performance.now() < deadline);
    throw new errors.ElementNotInteractableError('No input connection for the requested field');
  }

  async setValue(text, id) {
    const value = Array.isArray(text) ? text.join('') : text;
    if (this.context !== 'NATIVE_APP') {
      if (!await this.webElement('value', id, value)) throw new errors.ElementNotInteractableError();
      return;
    }
    await this.focusEditor(id);
    await this.command('input text ' + JSON.stringify(value));
  }

  async clear(id) {
    if (this.context !== 'NATIVE_APP') return this.setValue(null, id);
    const editor = await this.focusEditor(id);
    const length = editor.text?.length ?? 0;
    if (length) await this.command('input delete ' + length + ' ' + length);
  }

  async performActions(actions) {
    if (actions.length === 1 && actions[0]?.type === 'key') {
      for (const command of keyCommands(actions[0].actions)) await this.command(command);
      return;
    }
    const {start, end, hold} = parseTouch(actions);
    if (!end && !hold) {
      await this.command(`input tap ${start.x} ${start.y}`);
      return;
    }
    if (!hold) {
      await this.command(['input swipe', start.x, start.y, end.x, end.y, end.duration].join(' '));
      return;
    }
    // A pause while pressed (as sent by Appium MCP) requires separate touch phases.
    await this.command(`input down ${start.x} ${start.y}`);
    try {
      await wait(hold);
      if (!end) {
        await this.command(`input up ${start.x} ${start.y}`);
        return;
      }
      const begin = performance.now();
      let progress;
      do {
        await wait(16);
        progress = Math.min(1, (performance.now() - begin) / end.duration);
        const x = Math.round(start.x + (end.x - start.x) * progress);
        const y = Math.round(start.y + (end.y - start.y) * progress);
        await this.command(`input move ${x} ${y}`);
      } while (progress < 1);
      await this.command(`input up ${end.x} ${end.y}`);
    } catch (error) {
      await this.command(`input cancel ${start.x} ${start.y}`).catch(() => {});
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

/** Validate a viewport tap or swipe with an optional hold after pointer down. */
export function parseTouch(actions) {
  const [source] = actions;
  const steps = source?.actions ?? [];
  const [start, down] = steps;
  const up = steps.at(-1);
  const end = steps.at(-2)?.type === 'pointerMove' ? steps.at(-2) : null;
  const pause = steps[2]?.type === 'pause' ? steps[2] : null;
  const hold = pause?.duration ?? 0;
  const validMove = (step) =>
    step?.type === 'pointerMove' &&
    (step.origin ?? 'viewport') === 'viewport' &&
    [step.x, step.y].every((v) => Number.isSafeInteger(v) && v >= 0);
  if (
    actions.length !== 1 ||
    source?.type !== 'pointer' ||
    source.parameters?.pointerType !== 'touch' ||
    steps.length !== 3 + Number(Boolean(pause)) + Number(Boolean(end)) ||
    !Number.isInteger(hold) ||
    hold < 0 ||
    hold > 5000 ||
    !validMove(start) ||
    (start.duration ?? 0) !== 0 ||
    down?.type !== 'pointerDown' ||
    up?.type !== 'pointerUp' ||
    down.button !== 0 ||
    up.button !== 0 ||
    (end && (!validMove(end) || !Number.isInteger(end.duration) || end.duration < 1 || end.duration > 5000))
  ) {
    throw new errors.InvalidArgumentError('Use a single viewport tap or swipe with a move lasting 1–5000 ms');
  }
  return {start, end, hold};
}

const specialKeys = new Map([
  ['\uE003', 'DEL'],
  ['\uE004', 'TAB'],
  ['\uE006', 'ENTER'],
  ['\uE007', 'ENTER'],
  ['\uE00C', 'ESCAPE'],
  ['\uE00D', 'SPACE'],
  ['\uE012', 'DPAD_LEFT'],
  ['\uE013', 'DPAD_UP'],
  ['\uE014', 'DPAD_RIGHT'],
  ['\uE015', 'DPAD_DOWN'],
  ['\uE017', 'FORWARD_DEL'],
]);

// Validate the entire sequence before sending any input. Keys cannot be held
// across commands, and modifiers are not silently converted to literal text.
function keyCommands(steps) {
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
    if (specialKeys.has(value)) commands.push('input key ' + specialKeys.get(value));
    else if (value >= '\uE000' && value <= '\uF8FF') throw new errors.InvalidArgumentError('Unsupported special key');
    else commands.push('input text ' + JSON.stringify(value));
  }
  return commands;
}
