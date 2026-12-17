import assert from 'node:assert/strict';
import {test} from 'node:test';

import {ApkSimDriver} from '../lib/driver.js';
import {appOptions} from '../lib/launch.js';
import {snapshot} from '../lib/source.js';

function simulator(responses: Record<string, unknown> = {}) {
  const driver = new ApkSimDriver();
  const commands: string[] = [];
  driver.command = async (line) => {
    commands.push(line);
    const response = responses[line];
    return Buffer.from(typeof response === 'string' ? response : JSON.stringify(response ?? {}));
  };
  return {driver, commands};
}

test('passes only built-in device profiles to the launcher', () => {
  const opts = {apksimInstance: 'demo', appPackage: 'dev.test'};
  assert.deepEqual(appOptions({...opts, apksimProfile: 'tablet'}).profile, 'tablet');
  assert.throws(() => appOptions({...opts, apksimProfile: '../user.json'}));
});

test('IME hide uses Escape only while requested and never sends Back', async () => {
  const ime = {imeRequestedVisible: true};
  const {driver, commands} = simulator({'input ime': ime});
  const hide = driver.hideKeyboard();
  setTimeout(() => {
    ime.imeRequestedVisible = false;
  }, 5);
  await hide;
  await driver.hideKeyboard();
  assert.deepEqual(
    commands.filter((line) => line !== 'input ime'),
    ['input key ESCAPE'],
  );
});

test('rejects unsupported geometry before issuing a command', async () => {
  const {driver, commands} = simulator();
  await assert.rejects(driver.setWindowRect(2, 0, 500, 600));
  await assert.rejects(driver.setOrientation('diagonal'));
  assert.deepEqual(commands, []);
});

test('logcat returns new entries and rejects unknown types', async () => {
  const replies = {'logcat -t 500': 'first\nsecond\n'};
  const {driver} = simulator(replies);
  assert.equal((await driver.getLog('logcat')).length, 2);
  replies['logcat -t 500'] = 'second\nthird\n';
  assert.deepEqual(
    (await driver.getLog('logcat')).map((row) => row.message),
    ['third'],
  );
  await assert.rejects(driver.getLog('syslog'));
});

test('XPath 2 functions match the original elements and list overflow is scrollable', async () => {
  const {driver} = simulator();
  driver.tree = async () =>
    snapshot({
      windows: [
        {
          root: {
            class: 'android.widget.ListView',
            bounds: [0, 0, 100, 90],
            children: [{class: 'android.widget.TextView', text: 'Sample', bounds: [0, 70, 100, 100]}],
          },
        },
      ],
    });
  for (const query of [
    '//*[matches(@text,"^Sam")]',
    '//*[ends-with(@text,"ple")]',
    '//*[@scrollable="true"]',
  ]) {
    assert.equal((await driver.findElOrEls('xpath', query, true)).length, 1);
  }
});

test('validates a complete multi-tap sequence before interacting', async () => {
  const {driver, commands} = simulator();
  driver.tree = async () => snapshot({windows: [{root: {class: 'Button', bounds: [5, 10, 25, 30]}}]});
  const origin = await driver.findElOrEls('class name', 'Button', false);
  assert.deepEqual(await driver.findElOrEls('class name', 'Button', false), origin);
  const tap = [
    {type: 'pointerMove', origin, x: -1, y: 2},
    {type: 'pointerDown', button: 0},
    {type: 'pointerUp', button: 0},
  ];
  const actions = [...tap, {type: 'pause', duration: 0}, ...tap];
  const source = {type: 'pointer', parameters: {pointerType: 'touch'}, actions};
  await assert.rejects(driver.performActions([{...source, actions: actions.slice(0, -1)}]));
  assert.equal(commands.length, 0);
  await driver.performActions([source]);
  assert.deepEqual(commands, ['input tap 14 22', 'input tap 14 22']);
});

test('only the active dialog can be accepted', async () => {
  const {driver, commands} = simulator();
  const root = {
    class: 'Frame',
    children: [
      {class: 'Text', resourceId: 'android:id/alertTitle', text: 'Confirm'},
      {class: 'Button', resourceId: 'android:id/button1', enabled: true, bounds: [0, 0, 80, 40]},
    ],
  };
  let dumps = 0;
  driver.tree = async () => {
    dumps++;
    return snapshot({windows: [{name: 'dialog', root}]});
  };
  assert.equal(await driver.getAlertText(), 'Confirm');
  await driver.postAcceptAlert();
  assert.equal(dumps, 2);
  assert.deepEqual(commands, ['input tap 40 20']);
  driver.tree = async () =>
    snapshot(
      {
        windows: [
          {name: 'dialog', root},
          {name: 'top', focused: true, root: {class: 'Frame'}},
        ],
      },
      true,
    );
  await assert.rejects(driver.postAcceptAlert(), {name: 'NoAlertOpenError'});
});

test('attached sessions cannot stop the caller application', async () => {
  const {driver, commands} = simulator();
  await assert.rejects(driver.terminateApp('demo'), {name: 'UnsupportedOperationError'});
  assert.deepEqual(commands, []);
});

test('logcat preserves new lines when the last message repeats', async () => {
  const replies = {'logcat -t 500': 'one\ntwo\n'};
  const {driver} = simulator(replies);
  await driver.getLog('logcat');
  replies['logcat -t 500'] = 'one\ntwo\nthree\ntwo\n';
  const read = async () => (await driver.getLog('logcat')).map((row) => row.message);
  assert.deepEqual(await read(), ['three', 'two']);
  assert.deepEqual(await read(), []);
  replies['logcat -t 500'] = 'three\ntwo\ntwo\nfour  \n';
  assert.deepEqual(await read(), ['two', 'four  ']);
});

test('configuration waits accept a focused leaf window', async () => {
  const {driver, commands} = simulator({
    'dump-views': {windows: [{hasWindowFocus: true, root: {class: 'TextView'}}]},
  });
  await driver.waitForWindow();
  assert.deepEqual(commands, ['dump-views']);
});

test('switching back to native does not require the closed app to answer', async () => {
  const driver = new ApkSimDriver();
  driver.context = 'WEBVIEW_demo';
  driver.bridge = {
    connected: true,
    env: {APKSIM_WEB_SOCKET: '', APKSIM_WEB_TOKEN: 'a-b-c-d-e'},
    close() {},
    run: async () => null,
  };
  driver.getCurrentPackage = async () => {
    throw Error('App closed');
  };
  await driver.setContext(null);
  assert.equal(await driver.getCurrentContext(), 'NATIVE_APP');
});

test('WebView-only runners still reject native context switches', async () => {
  const driver = new ApkSimDriver();
  driver.context = 'WEBVIEW_demo';
  Object.assign(driver.opts, {apksimWebViewRunner: true});
  await assert.rejects(driver.setContext(null), {name: 'NoSuchContextError'});
  assert.equal(await driver.getCurrentContext(), 'WEBVIEW_demo');
});

for (const source of [
  {type: 'key'},
  {type: 'pointer', parameters: {pointerType: 'touch'}, actions: [null]},
  {type: 'wheel', actions: [{type: 'pause', duration: 0}]},
  {type: 'pointer', parameters: {pointerType: 'mouse'}, actions: [{type: 'pause'}]},
]) {
  test('rejects malformed or unsupported actions before input: ' + JSON.stringify(source), async () => {
    const {driver, commands} = simulator();
    await assert.rejects(driver.performActions([source as never]), {name: 'InvalidArgumentError'});
    assert.deepEqual(commands, []);
  });
}
