import {DOMImplementation} from '@xmldom/xmldom';
import api from 'appium/driver.js';
import xpath from 'xpath';

const {errors} = api;
const classes = new Map([
  ['com.android.internal.policy.DecorView', 'android.widget.FrameLayout'],
  ['androidx.compose.ui.platform.AndroidComposeView', 'android.view.View'],
]);
const aliases = new Map([
  ['className', 'class'],
  ['contentDescription', 'content-desc'],
  ['resourceId', 'resource-id'],
  ['longClickable', 'long-clickable'],
  ['packageName', 'package'],
]);

function clipped(bounds, parent) {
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
function isScrollable(view) {
  if (view.scrollable != null) return view.scrollable;
  if (!view.virtual || !view.bounds || !view.children?.length) return false;
  const [l, t, r, b] = view.bounds;
  return view.children.some((child) => {
    if (!child.bounds || child.shown === false) return false;
    const [x, y, right, bottom] = child.bounds;
    return x < l || y < t || right > r || bottom > b;
  });
}

function visit(view, parent, path, packageName, limit, all) {
  if (!view || view.shown === false || (view.visibility && view.visibility !== 'VISIBLE')) return;
  // Compose creates an empty interop host even when no Android Views are embedded.
  if (view.class === 'androidx.compose.ui.platform.AndroidViewsHandler' && !view.children?.length) return;
  const bounds = clipped(view.bounds, limit);
  if (bounds && (bounds[2] <= bounds[0] || bounds[3] <= bounds[1])) return;
  const cls = classes.get(view.class) ?? view.class;
  const tag = /^[a-zA-Z_][\w.-]*$/.test(cls) ? cls : 'node';
  const item = {
    view,
    inList: parent.inList || parent.cls === 'android.widget.ListView' || parent.cls?.endsWith('.RecyclerView'),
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

/** Collect visible screen records without constructing a DOM for native locators. */
export function snapshot({display, windows}, multi = false) {
  const root = {tag: 'hierarchy', children: [], display};
  const all = [];
  const screen = display && [0, 0, display.width, display.height];
  const active = windows.findLast((w) => w.focused || w.hasWindowFocus) ?? windows.at(-1);
  const [packageName, activity] = (active?.title ?? active?.name ?? '').split('/');
  for (const window of windows.toReversed()) {
    if (!multi && window !== active) continue;
    const title = window.title ?? window.name ?? '';
    const pkg = window.packageName ?? (title.includes('/') ? title.split('/')[0] : '');
    visit(window.root, root, window.name ?? title, pkg, screen, all);
  }
  return {root, all, packageName: active?.packageName ?? packageName, activity};
}

function attributes(item) {
  if (!item.view) {
    const {width, height, rotation} = item.display ?? {};
    return {index: 0, class: 'hierarchy', rotation, width, height};
  }
  const {view: v, cls, bounds, index, packageName, id} = item;
  const [x, y, r, b] = bounds ?? [];
  return {
    index,
    package: packageName,
    class: cls,
    text: v.password ? '' : (v.text ?? ''),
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
    hint: v.hint,
    error: v.error,
  };
}

export function attribute(item, name) {
  const attrs = attributes(item);
  const key = aliases.get(name) ?? name;
  return Object.hasOwn(attrs, key) && attrs[key] != null ? String(attrs[key]) : null;
}

const entities = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\n': '&#10;', '\r': '&#13;', '\t': '&#9;'};
function escape(value) {
  return typeof value === 'string' ? value.replace(/[&<>"\u0000-\u001f]/g, (c) => entities[c] ?? '') : value;
}

/** Serialize directly to avoid building and traversing a second tree. */
export function serialize(item) {
  let xml = '<' + item.tag;
  const attrs = attributes(item);
  for (const key in attrs) {
    if (attrs[key] != null) xml += ' ' + key + '="' + escape(attrs[key]) + '"';
  }
  if (!item.children.length) return xml + '/>';
  return xml + '>' + item.children.map(serialize).join('') + '</' + item.tag + '>';
}

function buildDocument(root) {
  const doc = new DOMImplementation().createDocument(null, root.tag, null);
  const records = new Map();
  function append(item, node) {
    const attrs = attributes(item);
    for (const key in attrs) {
      if (attrs[key] != null) node.setAttribute(key, String(attrs[key]));
    }
    if (item.view) records.set(node, item);
    for (const child of item.children) {
      append(child, node.appendChild(doc.createElement(child.tag)));
    }
  }
  append(root, doc.documentElement);
  return {doc, records};
}

function byXPath(root, selector) {
  // Cache only the full document, never a DOM for every possible subtree.
  const {doc, records} = root.view ? buildDocument(root) : (root.document ??= buildDocument(root));
  try {
    const nodes = xpath.select(selector, root.view ? doc.documentElement : doc);
    if (!Array.isArray(nodes) || nodes.some((n) => n.nodeType !== 1)) throw Error('Expected view elements');
    return nodes.filter((n) => records.has(n)).map((n) => records.get(n));
  } catch (err) {
    throw new errors.InvalidSelectorError(err.message);
  }
}

export function locate(tree, strategy, selector, context) {
  if (strategy === 'xpath') {
    // An exact attribute match needs no XML DOM. Complex expressions use the XPath engine.
    const exact = !context && /^\/\/\*\[@([a-z-]+)=(?:"([^"]*)"|'([^']*)')\]$/.exec(selector);
    if (exact) {
      const [, name, quoted, singleQuoted] = exact;
      return tree.all.filter((item) => attribute(item, name) === (quoted ?? singleQuoted));
    }
    return byXPath(context ?? tree.root, selector);
  }
  const match =
    strategy === 'id'
      ? (item) => item.id === selector
      : strategy === 'class name'
        ? (item) => item.cls === selector
        : (item) => item.view.desc === selector;
  const prefix = context && context.path + '.';
  return tree.all.filter((item) => (!prefix || item.path.startsWith(prefix)) && match(item));
}
