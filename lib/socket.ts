/**
 * Transports one native command per control.sock connection.
 * Validate the instance name, frame the request, enforce time and size
 * limits, and return the reply bytes. Callers interpret JSON, text or PNG.
 * The WebView bridge uses a separate connection and protocol.
 *
 * @module socket
 */

import {connect} from 'node:net';
import {homedir} from 'node:os';
import {join} from 'node:path';

import {errors} from 'appium/driver.js';

import {MAX_RESPONSE_BYTES, SOCKET_TIMEOUT_MS} from './constants.js';

export function socketPath(instance: unknown) {
  if (typeof instance !== 'string' || !/^[a-zA-Z0-9_][\w.-]*$/.test(instance))
    throw new errors.InvalidArgumentError('Invalid instance name');
  return join(homedir(), '.apksim', 'run', instance, 'control.sock');
}

export function decode(frame: Buffer) {
  const end = frame.indexOf(10);
  if (end < 0) throw new errors.UnknownError('Missing socket header');
  const header = frame.toString('utf8', 0, end);
  if (header.startsWith('ERR ')) throw new errors.UnknownError(header.slice(4));
  const data = frame.subarray(end + 1);
  if (header !== 'OK ' + data.length) throw new errors.UnknownError('Invalid response length: ' + header);
  return data;
}

// The simulator consumes one command per connection and replies after FIN.
export async function request(path: string, command: string, timeout = SOCKET_TIMEOUT_MS) {
  if (/[\r\n\0]/.test(command)) throw new errors.InvalidArgumentError('Expected a single command');
  const socket = connect(path);
  const deadline = setTimeout(
    () => socket.destroy(new errors.TimeoutError('Socket deadline exceeded')),
    timeout,
  );
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    socket.end(command + '\n');
    for await (const chunk of socket) {
      size += chunk.length;
      if (size > MAX_RESPONSE_BYTES) throw new errors.UnknownError('Oversized simulator response');
      chunks.push(chunk);
    }
    return decode(chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, size));
  } finally {
    clearTimeout(deadline);
    socket.destroy();
  }
}
