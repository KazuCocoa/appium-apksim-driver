import {connect} from 'node:net';
import {homedir} from 'node:os';
import {join} from 'node:path';

import {MAX_RESPONSE_BYTES, SOCKET_TIMEOUT_MS} from './constants.js';

export function socketPath(instance: unknown) {
  if (typeof instance !== 'string' || !/^[a-zA-Z0-9_][\w.-]*$/.test(instance))
    throw Error('Invalid instance name');
  return join(homedir(), '.apksim', 'run', instance, 'control.sock');
}

export function decode(frame: Buffer) {
  const end = frame.indexOf(10);
  if (end < 0) throw Error('Missing socket header');
  const header = frame.toString('utf8', 0, end);
  if (header.startsWith('ERR ')) throw Error(header.slice(4));
  const data = frame.subarray(end + 1);
  if (header !== 'OK ' + data.length) throw Error('Invalid response length: ' + header);
  return data;
}

// The simulator consumes one command per connection and replies after FIN.
export async function request(path: string, command: string, timeout = SOCKET_TIMEOUT_MS) {
  if (/[\r\n\0]/.test(command)) throw Error('Expected a single command');
  const socket = connect(path);
  const deadline = setTimeout(() => socket.destroy(Error('Socket deadline exceeded')), timeout);
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    socket.end(command + '\n');
    for await (const chunk of socket) {
      size += chunk.length;
      if (size > MAX_RESPONSE_BYTES) throw Error('Oversized simulator response');
      chunks.push(chunk);
    }
    return decode(chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, size));
  } finally {
    clearTimeout(deadline);
    socket.destroy();
  }
}
