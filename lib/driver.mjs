import {setTimeout as wait} from 'node:timers/promises';

import {DOMImplementation, XMLSerializer} from '@xmldom/xmldom';
import api from 'appium/driver.js';
import xpath from 'xpath';

import {request, socketPath} from './socket.mjs';

const {BaseDriver, errors} = api;
const key = 'element-6066-11e4-a52e-4f735466cecf';
const identity = (view) => JSON.stringify([view.class, view.resourceId, view.id, view.virtualId, view.desc]);

// Paths locate a view in a fresh snapshot. Never reuse the old tap coordinates.
function snapshot({windows}) {
  const doc = new DOMImplementation().createDocument(null, 'hierarchy', null);
  const records = new Map();
  function append(parent, view, path) {
    if (!view || view.shown === false) return;
    const node = doc.createElement(/^[a-zA-Z_][\w.-]*$/.test(view.class) ? view.class : 'node');
    const [l, t, r, b] = view.bounds ?? [];
    const attrs = {
      class: view.class,
      text: view.password ? '' : view.text,
      'resource-id': view.resourceId || view.id || view.testTag,
      'content-desc': view.desc,
      bounds: '[' + l + ',' + t + '][' + r + ',' + b + ']',
      enabled: view.enabled,
      clickable: view.clickable,
      focused: view.focused,
      scrollable: view.scrollable,
      checked: view.checked,
    };
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value ?? ''));
    parent.appendChild(node);
    records.set(node, {view, path});
    view.children?.forEach((child, i) => append(node, child, path + '.' + i));
  }
  for (const window of windows.toReversed()) append(doc.documentElement, window.root, window.name);
  return {doc, records};
}

export class ApkSimDriver extends BaseDriver {
  locatorStrategies = ['id', 'class name', 'accessibility id', 'xpath'];
  refs = new Map();
  nextId = 0;

  desiredCapConstraints = {apksimInstance: {presence: true, isString: true}};

  async createSession(...args) {
    const session = await super.createSession(...args);
    try {
      this.path = socketPath(this.opts.apksimInstance);
      if ((await this.command('ping')).toString().trim() !== 'pong') throw Error('Unexpected apksim response');
      return session;
    } catch (err) {
      await super.deleteSession(session[0]);
      throw new errors.SessionNotCreatedError('Cannot connect to apksim: ' + err.message);
    }
  }

  async deleteSession(id) {
    this.refs.clear();
    await super.deleteSession(id);
  }

  command(line) {
    return request(this.path, line);
  }

  async tree() {
    return JSON.parse(await this.command('dump-views'));
  }

  async getWindowRect() {
    const {width, height} = JSON.parse(await this.command('display'));
    return {x: 0, y: 0, width, height};
  }

  async getPageSource() {
    return new XMLSerializer().serializeToString(snapshot(await this.tree()).doc);
  }

  async findElOrEls(strategy, selector, many, context) {
    if (context) throw new errors.NotImplementedError();
    const {doc, records} = snapshot(await this.tree());
    let nodes;
    if (strategy === 'xpath') {
      try {
        nodes = xpath.select(selector, doc);
        if (!Array.isArray(nodes) || nodes.some((n) => !records.has(n))) throw Error('Expected view elements');
      } catch (err) {
        throw new errors.InvalidSelectorError(err.message);
      }
    } else {
      const attr = {id: 'resource-id', 'class name': 'class', 'accessibility id': 'content-desc'}[strategy];
      nodes = [...records.keys()].filter((node) => node.getAttribute(attr) === selector);
    }
    if (!many && !nodes.length) throw new errors.NoSuchElementError();
    const elements = (many ? nodes : nodes.slice(0, 1)).map((node) => {
      const {path, view} = records.get(node);
      const id = String(++this.nextId);
      if (this.refs.size >= 1000) this.refs.delete(this.refs.keys().next().value);
      this.refs.set(id, {path, identity: identity(view)});
      return {[key]: id};
    });
    return many ? elements : elements[0];
  }

  async current(id) {
    const ref = this.refs.get(id);
    if (ref) {
      const {records} = snapshot(await this.tree());
      for (const [node, {view, path}] of records) {
        if (path === ref.path && identity(view) === ref.identity) return {node, view};
      }
    }
    throw new errors.StaleElementReferenceError();
  }

  async getText(id) {
    return (await this.current(id)).node.getAttribute('text');
  }

  async getAttribute(name, id) {
    return (await this.current(id)).node.getAttribute(name);
  }

  async getElementRect(id) {
    const [x, y, right, bottom] = (await this.current(id)).view.bounds;
    return {x, y, width: right - x, height: bottom - y};
  }

  async click(id) {
    const {view} = await this.current(id);
    const [l, t, r, b] = view.bounds ?? [];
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
    await this.focusEditor(id);
    await this.command('input text ' + JSON.stringify(Array.isArray(text) ? text.join('') : text));
  }

  async clear(id) {
    const editor = await this.focusEditor(id);
    const length = editor.text?.length ?? 0;
    if (length) await this.command('input delete ' + length + ' ' + length);
  }

  async performActions(actions) {
    const {start, end, hold} = parseSwipe(actions);
    if (!hold) {
      await this.command(['input swipe', start.x, start.y, end.x, end.y, end.duration].join(' '));
      return;
    }
    // A pause while pressed (as sent by Appium MCP) requires separate touch phases.
    await this.command(`input down ${start.x} ${start.y}`);
    try {
      await wait(hold);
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
    // Each supported swipe includes the pointer-up event.
  }

  async getScreenshot() {
    return (await this.command('screenshot')).toString('base64');
  }
}

/** Validate a viewport swipe with an optional hold after pointer down. */
export function parseSwipe(actions) {
  const [source] = actions;
  const steps = source?.actions ?? [];
  const [start, down] = steps;
  const [end, up] = steps.slice(-2);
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
    steps.length !== (pause ? 5 : 4) ||
    !Number.isInteger(hold) ||
    hold < 0 ||
    hold > 5000 ||
    !validMove(start) ||
    !validMove(end) ||
    (start.duration ?? 0) !== 0 ||
    down?.type !== 'pointerDown' ||
    up?.type !== 'pointerUp' ||
    down.button !== 0 ||
    up.button !== 0 ||
    !Number.isInteger(end.duration) ||
    end.duration < 1 ||
    end.duration > 5000
  ) {
    throw new errors.InvalidArgumentError('Use a single viewport touch swipe lasting 1–5000 ms');
  }
  return {start, end, hold};
}
