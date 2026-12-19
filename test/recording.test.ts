import assert from 'node:assert/strict';
import {test} from 'node:test';

import {errors} from 'appium/driver.js';
import {ApkSimDriver} from '../lib/driver.js';
import {recordingOptions, ScreenRecorder} from '../lib/recording.js';

for (const options of [
  {videoSize: '540:1200'},
  {videoSize: '541x1200'},
  {videoSize: '0x0'},
  {videoSize: '8192x8192'},
  {timeLimit: 'oops'},
  {timeLimit: 0},
  {timeLimit: 1801},
  {bitRate: -1},
  {bitRate: '1M'},
]) {
  test('rejects recording options ' + JSON.stringify(options), () => {
    assert.throws(() => recordingOptions(options), errors.InvalidArgumentError);
  });
}

test('accepts numeric strings from Android clients', () => {
  const {rate, seconds} = recordingOptions({videoSize: '540x1200', bitRate: '2000000', timeLimit: '30'});
  assert.equal(rate, 2000000);
  assert.equal(seconds, 30);
  assert.throws(() => recordingOptions({bugReport: true}), errors.UnsupportedOperationError);
});

test('stopping before start needs no encoder', async () => {
  assert.equal(await new ScreenRecorder().stop(), '');
});

test('mobile recording accepts flat options and stops even after switching to a WebView', async () => {
  class TestDriver extends ApkSimDriver {
    get capture() {
      return this.recorder;
    }
  }
  const driver = new TestDriver();
  driver.capture.start = async (_, options) => {
    assert.equal(options?.videoSize, '540x1200');
    assert.equal(options?.timeLimit, 30);
    assert.equal(options?.forceRestart, true);
    return '';
  };
  driver.capture.stop = async (options) => {
    assert.equal(options?.remotePath, 'https://example.org/clip');
    assert.equal(options?.method, 'POST');
    return '';
  };
  await driver.execute('mobile:startRecordingScreen', [
    {forceRestart: true, timeLimit: 30, videoSize: '540x1200'},
  ]);
  driver.context = 'WEBVIEW_demo';
  await driver.execute('mobile: stopRecordingScreen', [
    {method: 'POST', remotePath: 'https://example.org/clip'},
  ]);
});
