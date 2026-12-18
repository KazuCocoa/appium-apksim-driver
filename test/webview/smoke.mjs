import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';

import {ELEMENT_KEY as key} from '../../lib/constants.ts';

const url = process.env.APPIUM_URL ?? 'http://127.0.0.1:4723';
const runner = process.env.APKSIM_WEB_RUNNER;
assert(runner || process.argv[2], 'Pass the test APK path');
async function call(path, body, method = body ? 'POST' : 'GET') {
  const response = await fetch(url + path, {
    method,
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  });
  const {value} = await response.json();
  if (!response.ok) throw Object.assign(new Error(value.message), {code: value.error});
  return value;
}

const {sessionId} = await call('/session', {
  capabilities: {
    alwaysMatch: {
      platformName: 'Android',
      'appium:automationName': 'ApkSim',
      'appium:apksimInstance': runner || 'web-' + Date.now().toString(36),
      ...(runner
        ? {
            'appium:appPackage': 'dev.example.simcheck',
            'appium:apksimWebViewRunner': true,
          }
        : {
            'appium:app': resolve(process.argv[2]),
            'appium:apksimWebView': true,
          }),
    },
    firstMatch: [{}],
  },
});
const cmd = (path, body) => call('/session/' + sessionId + path, body);
const find = (using, value) => cmd('/element', {using, value});
try {
  const web = 'WEBVIEW_dev.example.simcheck';
  let contexts;
  for (let i = 0; i < 150; i++) {
    contexts = await cmd('/contexts');
    if (contexts.includes(web)) break;
    await wait(100);
  }
  assert.deepEqual(contexts, runner ? [web] : ['NATIVE_APP', web]);
  await cmd('/context', {name: web});
  await cmd('/timeouts', {implicit: 5000});
  const field = await find('css selector', '#field');
  const execute = (script) => cmd('/execute/sync', {script, args: []});
  for (const script of [
    'return document.querySelectorAll("#field")',
    'return document.getElementsByTagName("input")',
  ]) {
    assert.deepEqual(await execute(script), [field]);
  }
  await assert.rejects(execute('return ('), {code: 'javascript error'});
  await assert.rejects(execute('return document.createElement("div")'), {code: 'stale element reference'});
  for (const [using, value] of [
    ['xpath', 'count(//input)'],
    ['xpath', '//['],
    ['css selector', '['],
  ]) {
    await assert.rejects(find(using, value), {code: 'invalid selector'});
  }
  assert.equal(await cmd('/title'), 'Demo');
  assert.equal(await cmd('/url'), 'https://example.test/');
  assert.match(await cmd('/source'), /<button/);
  const editor = '/element/' + field[key];
  await cmd(editor + '/value', {text: 'Appium 日本語'});
  const button = await find('xpath', '//button');
  assert.deepEqual(await find('id', 'go'), button);
  const submit = '/element/' + button[key];
  assert.equal(await cmd(submit + '/displayed'), true);
  assert.equal(await cmd(submit + '/enabled'), true);
  assert.ok((await cmd(submit + '/rect')).width > 0);
  await cmd(submit + '/click', {});
  assert.equal(await cmd(submit + '/text'), 'Appium 日本語');
  await cmd(editor + '/clear', {});
  assert.equal(await cmd('/execute/sync', {script: 'return arguments[0].value', args: [field]}), '');
  assert.deepEqual(
    await cmd('/execute/sync', {
      script:
        'return {tag: arguments[0].fields[0].localName, nodes: [arguments[0].fields[0], document.querySelector("#go")]}',
      args: [{fields: [field]}],
    }),
    {tag: 'input', nodes: [field, button]},
  );
  const batch = await cmd('/execute/sync', {
    script:
      'return Array.from({length: 1001}, () => document.body.appendChild(document.createElement("span")))',
    args: [],
  });
  assert.equal(batch.length, 1001);
  assert.equal(
    await cmd('/execute/sync', {script: 'return arguments[0].localName', args: [batch[0]]}),
    'span',
  );
  if (!runner) {
    await cmd('/context', {name: 'NATIVE_APP'});
    assert.match(await cmd('/source'), /android.webkit.WebView/);
  }
  console.log('PASS', runner ? 'instrumentation' : 'hybrid', web);
} finally {
  await call('/session/' + sessionId, undefined, 'DELETE');
}
