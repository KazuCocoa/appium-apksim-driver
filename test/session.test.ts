import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {test} from 'node:test';

import {ApkSimDriver} from '../lib/driver.js';
import {launchArgs} from '../lib/launch.js';

const appPackage = 'dev.example.demo';
const apksimInstance = 'test';
const app = resolve('my app.apk');

for (const target of [{app}, {appPackage}]) {
  test('launches ' + Object.keys(target)[0] + ' without wiping the instance', () => {
    assert.deepEqual(launchArgs({...target, apksimInstance}).slice(3), [
      ...(target.app ? [app] : ['run', appPackage]),
      '--instance',
      apksimInstance,
      '--headless',
    ]);
  });
}
for (const invalid of [{app: 'relative.apk'}, {appPackage: '--help'}, {appPackage: '../app'}, {}]) {
  test('rejects invalid launch ' + JSON.stringify(invalid), () => {
    assert.throws(() => launchArgs({apksimInstance, ...invalid}));
  });
}

test('reads the focused component without requesting the view hierarchy', async () => {
  const driver = new ApkSimDriver();
  const windows = [
    {id: 1, title: 'other/Other'},
    {id: 2, title: 'demo/demo.Main', activity: 'demo/.Main'},
  ];
  let focusedWindow = 2;
  driver.command = async (cmd) => {
    assert.equal(cmd, 'windows');
    return Buffer.from(JSON.stringify({windows, focusedWindow}));
  };
  assert.equal(await driver.getCurrentActivity(), '.Main');
  windows[1].title = 'demo/demo.ui.Detail';
  assert.equal(await driver.getCurrentActivity(), '.ui.Detail');
  windows[1].title = 'demo/demo2.Main';
  assert.equal(await driver.getCurrentActivity(), 'demo2.Main');
  focusedWindow = 1;
  assert.equal(await driver.getCurrentPackage(), 'other');
});

test('uses focused window for source, active element and lookup until settings change', async () => {
  const driver = new ApkSimDriver();
  const title = appPackage + '/.Main';
  const windows = ['dialog', 'behind'].map((text, i) => ({
    title,
    name: 'window' + i,
    focused: !i,
    root: {class: 'android.widget.Button', focused: true, text},
  }));
  driver.command = async (cmd) => {
    if (cmd === 'back') windows.shift();
    else assert.ok(['windows', 'dump-views'].includes(cmd));
    return Buffer.from(JSON.stringify({windows}));
  };
  assert.equal(await driver.getCurrentPackage(), appPackage);
  assert.equal(await driver.getCurrentActivity(), '.Main');
  const id = Object.values(await driver.active())[0];
  assert.equal(await driver.getText(id), 'dialog');
  const find = () => driver.findElOrEls('xpath', '//*[@text="behind"]', true);
  assert.equal((await find()).length, 0);
  assert.doesNotMatch(await driver.getPageSource(), /behind/);
  await assert.rejects(driver.updateSettings({enableMultiWindows: 'true'}));
  await driver.updateSettings({enableMultiWindows: true});
  assert.equal((await find()).length, 1);
  assert.match(await driver.getPageSource(), /behind/);
  await driver.back();
  await assert.rejects(driver.getText(id), {name: 'StaleElementReferenceError'});
});

for (const cls of ['android.widget.ListView', 'androidx.recyclerview.widget.RecyclerView']) {
  test('rejects recycled ' + cls + ' row at the same path', async () => {
    const driver = new ApkSimDriver();
    const row = {class: 'android.widget.TextView', text: 'first'};
    const windows = [{root: {class: cls, children: [row]}}];
    driver.command = async () => Buffer.from(JSON.stringify({windows}));
    const id = Object.values(await driver.findElOrEls('class name', row.class, false))[0];
    row.text = 'next';
    await assert.rejects(driver.click(id), {name: 'StaleElementReferenceError'});
  });
}

test('web context requires a connected test WebView and restores native locators', async () => {
  const driver = new ApkSimDriver();
  driver.getCurrentPackage = async () => appPackage;
  const name = 'WEBVIEW_' + appPackage;
  assert.deepEqual(await driver.getContexts(), ['NATIVE_APP']);
  await assert.rejects(driver.setContext(name), {name: 'NoSuchContextError'});
  driver.bridge = {
    connected: true,
    env: {APKSIM_WEB_SOCKET: '', APKSIM_WEB_TOKEN: 'a-b-c-d-e'},
    close() {},
    run: async (script, args = []) => {
      assert.match(script.toString(), /querySelectorAll/);
      assert.equal(args[0], '#test');
      return [];
    },
  };
  await driver.setContext(name);
  assert.equal(await driver.getCurrentContext(), name);
  assert.deepEqual(await driver.findElements('css selector', '#test'), []);
  await assert.rejects(driver.findElement('css selector', '#test'), {name: 'NoSuchElementError'});
  await driver.setContext(null);
  assert.equal(await driver.getCurrentContext(), 'NATIVE_APP');
  assert.throws(() => driver.validateLocatorStrategy('css selector'));
});

test('native IDs distinguish bare Compose tags from fully qualified resources', async () => {
  const driver = new ApkSimDriver();
  const root = {
    class: 'Frame',
    children: [
      {class: 'Button', resourceId: 'send', text: 'tag'},
      {class: 'Button', resourceId: appPackage + ':id/send', text: 'resource'},
    ],
  };
  driver.command = async () => Buffer.from(JSON.stringify({windows: [{title: appPackage + '/.Main', root}]}));
  for (const [id, text] of [
    ['send', 'tag'],
    [appPackage + ':id/send', 'resource'],
  ]) {
    const [element] = Object.values(await driver.findElOrEls('id', id, false));
    assert.equal(await driver.getText(element), text);
  }
});
