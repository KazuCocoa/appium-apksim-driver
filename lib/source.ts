import {DOMImplementation} from '@xmldom/xmldom';
import * as api from 'appium/driver.js';
import fontoxpath, {type IDomFacade} from 'fontoxpath';

export interface View {
  class: string;
  bounds?: number[];
  children?: View[];
  text?: string;
  desc?: string;
  id?: string;
  resourceId?: string;
  testTag?: string;
  [field: string]: unknown;
}
interface WindowDump {
  id?: number | string;
  name?: string;
  title?: string;
  packageName?: string;
  focused?: boolean;
  hasWindowFocus?: boolean;
  root: View;
}
interface Display {
  width: number;
  height: number;
  rotation: number;
}
interface Root {
  tag: string;
  children: Item[];
  display?: Display;
  document?: ReturnType<typeof buildDocument>;
}
export interface Item extends Root {
  view: View;
  bounds?: number[];
  path: string;
  packageName: string;
  index: number;
  inList: boolean;
  cls: string;
  id: string;
}
export type Tree = ReturnType<typeof snapshot> & {
  xml?: string;
  lastXPath?: {selector: string; items: Item[]; reusable?: boolean};
};
const {errors} = api;
const classes = new Map([
  ['com.android.internal.policy.DecorView', 'android.widget.FrameLayout'],
  ['androidx.compose.ui.platform.AndroidComposeView', 'android.view.View'],
]);
const aliases = new Map([
  ['name', 'text'],
  ['classname', 'class'],
  ['contentdescription', 'content-desc'],
  ['resourceid', 'resource-id'],
  ['longclickable', 'long-clickable'],
  ['importantforaccessibility', 'important-for-accessibility'],
  ['a11y-important', 'important-for-accessibility'],
  ['screenreaderfocusable', 'screen-reader-focusable'],
]);

function clipped(bounds?: number[], parent?: number[]) {
  if (!bounds || !parent) return bounds;
  return [
    Math.max(bounds[0], parent[0]),
    Math.max(bounds[1], parent[1]),
    Math.min(bounds[2], parent[2]),
    Math.min(bounds[3], parent[3]),
  ];
}

// The simulator omits scrollable for some Compose containers. Only infer it
// from overflow of the original bounds, before clipping to the parent.
function isScrollable(view: View) {
  if (view.scrollable != null) return view.scrollable;
  if (!view.bounds || !view.children?.length) return false;
  if (
    !view.virtual &&
    !['ListView', 'RecyclerView', 'ScrollView', 'HorizontalScrollView'].includes(
      view.class.split('.').at(-1)!,
    )
  )
    return false;
  const [l, t, r, b] = view.bounds;
  return view.children.some((child) => {
    if (!child.bounds || child.shown === false) return false;
    const [x, y, right, bottom] = child.bounds;
    return x < l || y < t || right > r || bottom > b;
  });
}

function visit(
  view: View,
  parent: Root | Item,
  path: string,
  packageName: string,
  limit: number[] | undefined,
  all: Item[],
) {
  if (!view || view.shown === false || (view.visibility && view.visibility !== 'VISIBLE')) return;
  // Compose creates an empty interop host even when no Android Views are embedded.
  if (view.class === 'androidx.compose.ui.platform.AndroidViewsHandler' && !view.children?.length) return;
  const bounds = clipped(view.bounds, limit);
  if (bounds && (bounds[2] <= bounds[0] || bounds[3] <= bounds[1])) return;
  const cls = classes.get(view.class) ?? view.class;
  const tag = /^[a-zA-Z_][\w.-]*$/.test(cls) ? cls : 'node';
  const item: Item = {
    view,
    inList:
      'cls' in parent &&
      (parent.inList || parent.cls === 'android.widget.ListView' || parent.cls.endsWith('.RecyclerView')),
    path,
    bounds,
    tag,
    children: [],
    index: parent.children.length,
    packageName,
    cls,
    id: view.resourceId || view.id || view.testTag || '',
  };
  parent.children.push(item);
  all.push(item);
  view.children?.forEach((child, i) => visit(child, item, path + '.' + i, packageName, bounds ?? limit, all));
}

interface WindowList {
  windows: WindowDump[];
  focusedWindow?: WindowDump['id'];
}

export function focusedWindow({windows, focusedWindow: id}: WindowList) {
  const active = id == null ? undefined : windows.find((window) => window.id === id);
  return active ?? windows.findLast((window) => window.focused || window.hasWindowFocus);
}

/** Collect visible screen records without constructing a DOM for native locators. */
export function snapshot(dump: WindowList & {display?: Display}, multi = false) {
  const {display, windows} = dump;
  const root: Root = {tag: 'hierarchy', children: [], display};
  const all: Item[] = [];
  const screen = display && [0, 0, display.width, display.height];
  const active = focusedWindow(dump) ?? windows.at(-1);
  const [packageName, activity] = (active?.title ?? active?.name ?? '').split('/');
  let activePath = '';
  const occurrences = new Map<string, number>();
  for (const window of windows.toReversed()) {
    const title = window.title ?? window.name ?? '';
    const pkg = window.packageName ?? (title.includes('/') ? title.split('/')[0] : '');
    // Window titles can repeat (e.g. a dialog over its activity).
    const windowKey = JSON.stringify([window.id, window.name ?? title, pkg]);
    const occurrence = occurrences.get(windowKey) ?? 0;
    occurrences.set(windowKey, occurrence + 1);
    if (!multi && window !== active) continue;
    const path = windowKey + ':' + occurrence;
    if (window === active) activePath = path;
    visit(window.root, root, path, pkg, screen, all);
  }
  return {
    root,
    all,
    activePath,
    packageName: active?.packageName ?? packageName,
    activity,
  };
}

function visibleText(view: View) {
  return view.password ? '' : (view.text ?? '');
}

function attributes(item: Root | Item): Record<string, unknown> {
  if (!('view' in item)) {
    const {width, height, rotation} = item.display ?? {};
    return {
      index: 0,
      class: 'hierarchy',
      rotation: rotation && rotation >= 90 ? rotation / 90 : rotation,
      width,
      height,
    };
  }
  const {view: v, cls, bounds, index, packageName, id} = item;
  const [x, y, r, b] = bounds ?? [];
  return {
    index,
    package: packageName,
    class: cls,
    text: visibleText(v),
    'resource-id': id,
    'content-desc': v.desc ?? '',
    checkable: v.checkable ?? v.checked != null,
    checked: v.checked ?? false,
    clickable: v.clickable ?? false,
    enabled: v.enabled ?? false,
    focusable: v.focusable ?? Boolean(v.virtual && v.clickable),
    focused: v.focused ?? false,
    'long-clickable': v.longClickable ?? (cls === 'android.widget.EditText' && !!v.enabled),
    password: v.password ?? false,
    scrollable: isScrollable(v),
    selected: v.selected ?? false,
    bounds: bounds ? '[' + x + ',' + y + '][' + r + ',' + b + ']' : '',
    displayed: true,
    'accessibility-focused': v.accessibilityFocused,
    'important-for-accessibility': v.importantForAccessibility,
    'screen-reader-focusable': v.screenReaderFocusable,
    'content-invalid': v.contentInvalid,
    'input-type': v.inputType,
    hint: v.hint,
    error: v.error,
  };
}

// XML 1.0 excludes some controls and unpaired surrogates. The Unicode flag
// keeps supplementary characters intact. Raw WebDriver attributes stay unchanged.
const invalidXml = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/u;
const invalidXmlChars = new RegExp(invalidXml.source, 'gu');
const xmlEscapes = new RegExp(invalidXml.source + '|[&<>"\\n\\r\\t]', 'gu');
function xmlValue(value: unknown) {
  if (typeof value !== 'string') return String(value);
  return invalidXml.test(value) ? value.replace(invalidXmlChars, '') : value;
}

// XPath sees literal XML attributes without WebDriver aliases or null strings.
function xmlAttribute(item: Item, key: string) {
  // Skip building the full attribute map for frequent exact-match lookups.
  if (key === 'text') return xmlValue(visibleText(item.view));
  if (key === 'resource-id') return xmlValue(item.id);
  const attrs = attributes(item);
  return Object.hasOwn(attrs, key) && attrs[key] != null ? xmlValue(attrs[key]) : null;
}

export function attribute(item: Item, name: string) {
  const normalized = name.toLowerCase();
  const key = aliases.get(normalized) ?? normalized;
  if (key === 'selection-start') return String(item.view.selectionStart ?? null);
  if (key === 'selection-end') return String(item.view.selectionEnd ?? null);
  const attrs = attributes(item);
  if (key === 'index' || !Object.hasOwn(attrs, key)) {
    throw new errors.UnknownCommandError('Unknown element attribute ' + name);
  }
  // UA2 returns the literal string "null" for absent optional attributes.
  const value = attrs[key];
  if ((key === 'content-desc' || key === 'resource-id') && value === '') return 'null';
  return String(value ?? null);
}

const entities: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  '\n': '&#10;',
  '\r': '&#13;',
  '\t': '&#9;',
};
function escape(value: unknown) {
  return typeof value === 'string' ? value.replace(xmlEscapes, (c) => entities[c] ?? '') : value;
}

/** Serialize directly to avoid building and traversing a second tree. */
export function serialize(item: Root): string {
  let xml = '<' + item.tag;
  const attrs = attributes(item);
  for (const key in attrs) {
    if (attrs[key] != null) xml += ' ' + key + '="' + escape(attrs[key]) + '"';
  }
  if (!item.children.length) return xml + '/>';
  return xml + '>' + item.children.map(serialize).join('') + '</' + item.tag + '>';
}

function buildDocument(root: Root) {
  const doc = new DOMImplementation().createDocument(null, root.tag, null);
  const records = new Map<object, Item>();
  function append(item: Root | Item, node: ReturnType<typeof doc.createElement>) {
    const attrs = attributes(item);
    for (const key in attrs) {
      if (attrs[key] != null) node.setAttribute(key, xmlValue(attrs[key]));
    }
    if ('view' in item) records.set(node, item);
    for (const child of item.children) {
      const element = doc.createElement(child.tag);
      node.appendChild(element);
      append(child, element);
    }
  }
  append(root, doc.documentElement!);
  return {doc, records};
}

// Our hierarchy has no namespaces. Look up a named attribute directly instead
// of copying and filtering every attribute on each visited element.
const facade: IDomFacade = Object.create(fontoxpath.domFacade);
facade.getAllAttributes = (node, bucket) => {
  if (bucket?.startsWith('name-') && node.nodeType === 1) {
    const attr = (node as Element).getAttributeNode(bucket.slice(5));
    return attr ? [attr] : [];
  }
  return fontoxpath.domFacade.getAllAttributes(node, bucket);
};

function byXPath(root: Root, selector: string) {
  // Cache only the full document, never a DOM for every possible subtree.
  const {doc, records} = 'view' in root ? buildDocument(root) : (root.document ??= buildDocument(root));
  try {
    const context = 'view' in root ? doc.documentElement : doc;
    // Evaluate directly so XPath 2 functions never pay for a failed XPath 1 pass.
    const nodes = fontoxpath.evaluateXPathToNodes(selector, context, facade);
    if (nodes.some((n) => n.nodeType !== 1)) throw Error('Expected view elements');
    return nodes.filter((n) => records.has(n)).map((n) => records.get(n)!);
  } catch (err) {
    throw new errors.InvalidSelectorError((err as Error).message);
  }
}

// Only inspect function calls on a repeat lookup. XPath can depend on time
// or call extension functions even if the UI has not changed.
const stableFunctions = new Set([
  'contains',
  'starts-with',
  'ends-with',
  'matches',
  'lower-case',
  'upper-case',
  'normalize-space',
  'position',
  'last',
  'not',
  'count',
  'string',
]);

function canReuseXPath(selector: string) {
  if (selector.includes('#') || selector.includes('=>')) return false;
  if (!selector.includes('(')) return true;
  try {
    const doc = new DOMImplementation().createDocument(null, 'query', null);
    const ast = fontoxpath.parseScript<Element>(selector, {}, doc as unknown as Document);
    const functions = ast.getElementsByTagNameNS('*', 'functionName');
    return Array.from(functions).every(
      (fn) =>
        fn.getAttribute('xqx:URI') === 'http://www.w3.org/2005/xpath-functions' &&
        stableFunctions.has(fn.textContent ?? ''),
    );
  } catch {
    // Cache analysis must never change whether a valid lookup succeeds.
    return false;
  }
}

export function locate(tree: Tree, strategy: string, selector: string, context?: Item) {
  if (strategy === 'xpath') {
    // An exact attribute match needs no XML DOM. Complex expressions use the XPath engine.
    const exact = !context && /^\/\/\*\[@([a-z-]+)=(?:"([^"]*)"|'([^']*)')\]$/.exec(selector);
    if (exact) {
      const [, name, quoted, singleQuoted] = exact;
      return tree.all.filter((item) => xmlAttribute(item, name) === (quoted ?? singleQuoted));
    }
    if (context) return byXPath(context, selector);
    const last = tree.lastXPath;
    if (last?.selector === selector) {
      last.reusable ??= canReuseXPath(selector);
      if (last.reusable) return last.items;
      return byXPath(tree.root, selector);
    }
    const items = byXPath(tree.root, selector);
    tree.lastXPath = {selector, items};
    return items;
  }
  const match: (item: Item) => boolean =
    strategy === 'id'
      ? (item) => item.id === selector
      : strategy === 'class name'
        ? (item) => item.cls === selector
        : (item) => item.view.desc === selector;
  const prefix = context && context.path + '.';
  return tree.all.filter((item) => (!prefix || item.path.startsWith(prefix)) && match(item));
}
