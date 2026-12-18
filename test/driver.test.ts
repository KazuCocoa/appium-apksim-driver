import assert from 'node:assert/strict';
import {test} from 'node:test';

import {type Source, ApkSimDriver, parseTouch} from '../lib/driver.js';
import {decode, request, socketPath} from '../lib/socket.js';
import {snapshot, type View} from '../lib/source.js';

test('decodes lengths in bytes, preserving binary output', () => {
  const body = Buffer.from([10, 0, 255]);
  assert.deepEqual(decode(Buffer.concat([Buffer.from('OK 3\n'), body])), body);
});
for (const frame of ['OK 10\nabc', 'OK 1\nabc', 'OK 3', 'ERR unavailable\n']) {
  test('rejects ' + JSON.stringify(frame), () =>
    assert.throws(() => decode(Buffer.from(frame)), {name: 'UnknownError'}),
  );
}
test('rejects invalid instances and multiline commands', async () => {
  assert.throws(() => socketPath('../demo'), {name: 'InvalidArgumentError'});
  assert.throws(() => socketPath(undefined), {name: 'InvalidArgumentError'});
  await assert.rejects(request('unused', 'ping\nhelp'), {
    name: 'InvalidArgumentError',
    message: /single command/,
  });
});

function fixture() {
  const driver = new ApkSimDriver();
  const view: View = {
    class: 'android.widget.Button',
    desc: 'counter',
    text: 'A & B',
    id: 'count',
    shown: true,
  };
  driver.tree = async () => snapshot({windows: [{name: 'app', root: view}]});
  return {view, driver};
}

for (const [strategy, selector] of [
  ['id', 'count'],
  ['class name', 'android.widget.Button'],
  ['accessibility id', 'counter'],
  ['xpath', '//android.widget.Button[@text="A & B"]'],
]) {
  test('resolves ' + strategy + ' and rechecks identity after UI changes', async () => {
    const {driver, view} = fixture();
    const ref = await driver.findElOrEls(strategy, selector, false);
    const [id] = Object.values(ref);
    assert.match(await driver.getPageSource(), /A &amp; B/);
    view.text = 'Changed';
    assert.equal(await driver.getText(id), 'Changed');
    view.id = 'other';
    await assert.rejects(driver.getText(id), {name: 'StaleElementReferenceError'});
  });
}
test('excludes hidden views and masks passwords', async () => {
  const {driver, view} = fixture();
  view.password = true;
  assert.doesNotMatch(await driver.getPageSource(), /A &amp; B/);
  view.shown = false;
  assert.deepEqual(await driver.findElOrEls('class name', view.class, true), []);
});

const swipe: Source = {
  type: 'pointer',
  parameters: {pointerType: 'touch'},
  actions: [
    {type: 'pointerMove', x: 20, y: 800},
    {type: 'pointerDown', button: 0},
    {type: 'pointerMove', x: 20, y: 200, duration: 450},
    {type: 'pointerUp', button: 0},
  ],
};
test('translates a complete swipe', async () => {
  const driver = new ApkSimDriver();
  driver.command = async (cmd) => {
    assert.equal(cmd, 'input swipe 20 800 20 200 450');
    return Buffer.alloc(0);
  };
  await driver.performActions([swipe]);
});
test('reports the display rectangle for MCP', async () => {
  const driver = new ApkSimDriver();
  driver.command = async (cmd) => {
    assert.equal(cmd, 'display');
    return Buffer.from('{"width":1080,"height":2400}');
  };
  assert.deepEqual(await driver.getWindowRect(), {x: 0, y: 0, width: 1080, height: 2400});
});
test('resolves pointer offsets and keeps a single swipe on the fast path', async () => {
  const driver = new ApkSimDriver();
  const calls: string[] = [];
  driver.command = async (line) => {
    calls.push(line);
    return Buffer.alloc(0);
  };
  const move = {type: 'pointerMove', origin: 'pointer', x: -10, y: -600, duration: 450};
  await driver.performActions([{...swipe, actions: swipe.actions.with(2, move)}]);
  assert.deepEqual(calls, ['input swipe 20 800 10 200 450']);
});

test('accumulates relative moves across a pause and validates the full path before touching', async () => {
  const driver = new ApkSimDriver();
  const calls: string[] = [];
  driver.command = async (line) => {
    calls.push(line);
    return Buffer.alloc(0);
  };
  const move = {type: 'pointerMove', origin: 'pointer', x: 10, y: -100, duration: 0};
  const actions = swipe.actions.toSpliced(2, 1, move, {type: 'pause', duration: 1}, move);
  for (const invalid of [
    {x: -31},
    {y: -701},
    {duration: -1},
    {duration: 5001},
    {x: 0.5},
    {origin: 'invalid'},
  ]) {
    await assert.rejects(
      driver.performActions([{...swipe, actions: actions.with(4, {...move, ...invalid})}]),
      {name: 'InvalidArgumentError'},
    );
  }
  assert.deepEqual(calls, []);
  await driver.performActions([{...swipe, actions}]);
  assert.deepEqual(calls, ['input down 20 800', 'input move 30 700', 'input move 40 600', 'input up 40 600']);
});

const paused = (duration: number) => [
  {...swipe, actions: swipe.actions.toSpliced(2, 0, {type: 'pause', duration})},
];
test('honors the pause used by MCP scroll and cancels interrupted touches', async () => {
  assert.equal(parseTouch(paused(250)).path[0], 250);
  const driver = new ApkSimDriver();
  const calls: string[] = [];
  driver.command = async (cmd) => {
    calls.push(cmd);
    if (cmd.startsWith('input move')) throw Error('interrupted');
    return Buffer.alloc(0);
  };
  await assert.rejects(driver.performActions(paused(1)), /interrupted/);
  assert.equal(calls[0], 'input down 20 800');
  assert.equal(calls.at(-1), 'input cancel 20 800');
});
for (const [label, actions] of Object.entries({
  empty: [],
  negativePause: paused(-1),
  longPause: paused(5001),
  multi: [swipe, swipe],
  partial: [{...swipe, actions: swipe.actions.slice(0, 2)}],
  relative: [{...swipe, actions: swipe.actions.with(0, {...swipe.actions[0], origin: 'pointer'})}],
})) {
  test('rejects ' + label + ' gestures', () =>
    assert.throws(() => parseTouch(actions), {name: 'InvalidArgumentError'}),
  );
}
test('uses one snapshot before tapping an editor and checks focus again after the tap', async () => {
  const {driver, view} = fixture();
  Object.assign(view, {class: 'android.widget.EditText', enabled: true, bounds: [0, 0, 80, 32]});
  const [id] = Object.values(await driver.findElOrEls('id', 'count', false));
  const calls: string[] = [];
  const tree = driver.tree;
  driver.tree = async () => {
    calls.push('dump-views');
    return tree();
  };
  driver.command = async (cmd) => {
    calls.push(cmd);
    if (cmd === 'input tap 40 16') view.focused = true;
    return Buffer.from('{"connection":"active"}');
  };
  await driver.setValue('ok', id);
  assert.deepEqual(calls, ['dump-views', 'input tap 40 16', 'input ime', 'dump-views', 'input text "ok"']);
});

test('accepts focused Compose editors before first IME commit and quotes the payload', async () => {
  const {driver, view} = fixture();
  Object.assign(view, {enabled: true, focused: true, class: 'android.widget.EditText'});
  const calls: string[] = [];
  driver.command = async (cmd) => {
    calls.push(cmd);
    return Buffer.from(JSON.stringify({connection: 'none', lastStartInput: 'connection=true'}));
  };
  const [id] = Object.values(await driver.findElOrEls('id', 'count', false));
  const text = '日本語 "Hello"\n';
  await driver.setValue(text, id);
  assert.deepEqual(calls, ['input ime', 'input text ' + JSON.stringify(text)]);
});

test('clear deletes around the current cursor, including UTF-16 pairs', async () => {
  const {driver} = fixture();
  const calls: string[] = [];
  driver.focusEditor = async () => ({class: 'android.widget.EditText', text: '日🗼'});
  driver.command = async (line) => {
    calls.push(line);
    return Buffer.alloc(0);
  };
  await driver.clear('1');
  assert.deepEqual(calls, ['input delete 3 3']);
});

test('does not type into a non-editor', async () => {
  const {driver} = fixture();
  const [id] = Object.values(await driver.findElOrEls('id', 'count', false));
  await assert.rejects(driver.setValue('value', id), {name: 'ElementNotInteractableError'});
});

test('reads current Compose bounds before tapping', async () => {
  const {driver, view} = fixture();
  Object.assign(view, {enabled: true, bounds: [0, 0, 10, 10], virtual: true, virtualId: 5});
  const [id] = Object.values(await driver.findElOrEls('id', 'count', false));
  view.bounds = [10, 12, 40, 34];
  assert.deepEqual(await driver.getElementRect(id), {x: 10, y: 12, width: 30, height: 22});
  driver.command = async (line) => {
    assert.equal(line, 'input tap 25 23');
    return Buffer.alloc(0);
  };
  await driver.click(id);
  view.virtualId = 6;
  await assert.rejects(driver.click(id), {name: 'StaleElementReferenceError'});
});
test('requires a local simulator instance name', async () => {
  const driver = new ApkSimDriver();
  await assert.rejects(
    driver.createSession({
      alwaysMatch: {platformName: 'Android', 'appium:apksimInstance': '../outside'},
      firstMatch: [{}],
    }),
    {name: 'InvalidArgumentError', message: /Invalid instance name/},
  );
  assert.equal(driver.sessionId, null);
});

test('preserves connection failures as the cause of a failed session', async () => {
  const driver = new ApkSimDriver();
  const cause = new Error('connection refused');
  driver.command = async () => {
    throw cause;
  };
  await assert.rejects(
    driver.createSession({
      alwaysMatch: {platformName: 'Android', 'appium:apksimInstance': 'demo'},
      firstMatch: [{}],
    }),
    {name: 'SessionNotCreatedError', cause},
  );
  assert.equal(driver.sessionId, null);
});

test('sends a viewport tap with no drag', async () => {
  const driver = new ApkSimDriver();
  const calls: string[] = [];
  driver.command = async (line) => {
    calls.push(line);
    return Buffer.alloc(0);
  };
  await driver.performActions([{...swipe, actions: swipe.actions.toSpliced(2, 1)}]);
  assert.deepEqual(calls, ['input tap 20 800']);
});
test('validates paired key actions before sending text', async () => {
  const driver = new ApkSimDriver();
  const calls: string[] = [];
  driver.command = async (line) => {
    calls.push(line);
    return Buffer.alloc(0);
  };
  const keys = (values: string[]) => [
    {
      type: 'key',
      actions: values.flatMap((value) => [
        {type: 'keyDown', value},
        {type: 'keyUp', value},
      ]),
    },
  ];
  await assert.rejects(driver.performActions(keys(['a', '\uE008'])), {name: 'InvalidArgumentError'});
  assert.deepEqual(calls, []);
  await driver.performActions(keys(['日', '\uE003', '\uE007']));
  assert.deepEqual(calls, ['input text "日"', 'input key DEL', 'input key ENTER']);
});
