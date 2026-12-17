import assert from 'node:assert/strict';
import {test} from 'node:test';

import {ApkSimDriver} from '../lib/driver.js';
import {launchArgs} from '../lib/launch.js';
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
  assert.deepEqual(launchArgs({...opts, apksimProfile: 'tablet'}).slice(-2), ['--profile', 'tablet']);
  assert.throws(() => launchArgs({...opts, apksimProfile: '../user.json'}));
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
