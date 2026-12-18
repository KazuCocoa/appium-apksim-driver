/**
 * Parses W3C touch sequences and key pairs without device I/O.
 * Resolve pointer-relative coordinates and validate timing and key values.
 * The driver resolves element origins from live bounds, splits gestures
 * and dispatches them only after validating the entire sequence.
 *
 * @module actions
 */

import {errors} from 'appium/driver.js';

import {ELEMENT_KEY, MAX_ACTION_DURATION_MS, SPECIAL_KEYS} from './constants.js';

export interface Step {
  type: string;
  origin?: string | Record<string, string>;
  button?: number;
  value?: string;
  duration?: number;
  x?: number;
  y?: number;
}

export interface Source {
  type: string;
  parameters?: {pointerType?: string};
  actions: Step[];
}

type Point = {x: number; y: number; duration: number};

export interface Touch {
  start: Point;
  path: (Point | number)[];
}

export function isElementMove(step: Step): step is Step & {origin: Record<string, string>} {
  if (step.type !== 'pointerMove' || typeof step.origin !== 'object') return false;
  const id = step.origin?.[ELEMENT_KEY];
  return typeof id === 'string' && id.length > 0;
}

export function durationOf(step: Step) {
  const {duration = 0} = step;
  if (!Number.isInteger(duration) || duration < 0 || duration > MAX_ACTION_DURATION_MS)
    throw new errors.InvalidArgumentError(`Expected a duration of 0–${MAX_ACTION_DURATION_MS} ms`);
  return duration;
}

function moveTo(step: Step, previous?: Point): Point {
  const {origin = 'viewport', x, y} = step;
  if (
    step.type !== 'pointerMove' ||
    typeof x !== 'number' ||
    !Number.isSafeInteger(x) ||
    typeof y !== 'number' ||
    !Number.isSafeInteger(y)
  )
    throw new errors.InvalidArgumentError('Expected a viewport move or an offset from a previous move');
  let left = x;
  let top = y;
  if (origin === 'pointer' && previous) {
    left += previous.x;
    top += previous.y;
  } else if (origin !== 'viewport') {
    throw new errors.InvalidArgumentError('Relative touch moves require a previous position');
  }
  if (![left, top].every((v) => Number.isSafeInteger(v) && v >= 0))
    throw new errors.InvalidArgumentError('Invalid touch coordinates');
  return {x: left, y: top, duration: durationOf(step)};
}

/** Resolve relative moves and validate the entire gesture before sending a touch. */
export function parseTouch(actions: Source[]): Touch {
  const [source] = actions;
  const steps = source?.actions ?? [];
  const [first, down] = steps;
  const up = steps.at(-1);
  if (
    actions.length !== 1 ||
    source?.type !== 'pointer' ||
    source.parameters?.pointerType !== 'touch' ||
    down?.type !== 'pointerDown' ||
    down.button !== 0 ||
    up?.type !== 'pointerUp' ||
    up.button !== 0
  )
    throw new errors.InvalidArgumentError('Expected one complete touch gesture');
  const start = moveTo(first);
  const path: Touch['path'] = [];
  let current = start;
  for (const step of steps.slice(2, -1)) {
    if (step.type === 'pause') {
      path.push(durationOf(step));
    } else {
      current = moveTo(step, current);
      path.push(current);
    }
  }
  return {start, path};
}

// Validate the entire sequence before sending any input. Keys cannot be held
// across commands, and modifiers are not silently converted to literal text.
export function keyCommands(steps: Step[]) {
  const commands = [];
  for (let i = 0; i < steps.length; i += 2) {
    const down = steps[i];
    const up = steps[i + 1];
    const value = down?.value;
    if (
      down?.type !== 'keyDown' ||
      up?.type !== 'keyUp' ||
      typeof value !== 'string' ||
      [...value].length !== 1 ||
      value !== up.value
    ) {
      throw new errors.InvalidArgumentError('Expected paired keyDown and keyUp actions');
    }
    const specialKey = SPECIAL_KEYS.get(value);
    if (specialKey) {
      commands.push('input key ' + specialKey);
    } else if (value >= '\uE000' && value <= '\uF8FF') {
      throw new errors.InvalidArgumentError('Unsupported special key');
    } else {
      commands.push('input text ' + JSON.stringify(value));
    }
  }
  return commands;
}
