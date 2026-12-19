import assert from 'node:assert/strict';
import {test} from 'node:test';

import {errors} from 'appium/driver.js';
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
