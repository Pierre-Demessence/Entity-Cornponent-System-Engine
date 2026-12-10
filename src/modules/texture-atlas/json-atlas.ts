import type { SpriteClip } from '#modules/animation/index';
import type { AtlasFrame, ParsedAtlas } from './texture-atlas';

import { asArray, asNumber, asObject, asString } from '#validation';

/**
 * Result of parsing an Aseprite sprite-sheet export: the frames, plus one
 * playable clip per frame tag.
 */
export interface ParsedAsepriteAtlas extends ParsedAtlas {
  /** Tag name → clip. Empty when the sheet was exported without tags. */
  clips: Record<string, SpriteClip>;
}

interface JsonFrame {
  name: string;
  /** Frame display time in ms (Aseprite), when the export carries it. */
  duration: number | undefined;
  rect: AtlasFrame;
}

/** Aseprite's own default frame time, used when an export omits `duration`. */
const DEFAULT_DURATION_MS = 100;

function readRoot(source: string | object): Record<string, unknown> {
  let value: unknown = source;
  if (typeof source === 'string') {
    try {
      value = JSON.parse(source);
    }
    catch (error) {
      throw new Error(`texture-atlas: invalid JSON: ${(error as Error).message}`, { cause: error });
    }
  }
  return asObject(value, 'texture-atlas: atlas');
}

function readFrame(name: string, raw: unknown): JsonFrame {
  const label = `texture-atlas: frame '${name}'`;
  const entry = asObject(raw, label);
  if (entry.rotated === true)
    throw new Error(`${label} is rotated, which is not supported`);
  if (entry.trimmed === true)
    throw new Error(`${label} is trimmed, which is not supported; export the sheet with trimming off`);
  const path = `texture-atlas: frames['${name}']`;
  const rect = asObject(entry.frame, `${path}.frame`);
  return {
    name,
    duration: entry.duration === undefined ? undefined : asNumber(entry.duration, `${path}.duration`),
    rect: {
      h: asNumber(rect.h, `${path}.frame.h`),
      w: asNumber(rect.w, `${path}.frame.w`),
      x: asNumber(rect.x, `${path}.frame.x`),
      y: asNumber(rect.y, `${path}.frame.y`),
    },
  };
}

/** Reads the `frames` of a TexturePacker or Aseprite export, hash or array form, in file order. */
function readFrames(root: Record<string, unknown>): JsonFrame[] {
  const raw = root.frames;
  const frames: JsonFrame[] = [];
  const seen = new Set<string>();
  const push = (name: string, entry: unknown): void => {
    if (seen.has(name))
      throw new Error(`texture-atlas: frame '${name}' appears twice`);
    seen.add(name);
    frames.push(readFrame(name, entry));
  };
  if (Array.isArray(raw)) {
    raw.forEach((entry, index) => {
      const label = `texture-atlas: frames[${index}]`;
      push(asString(asObject(entry, label).filename, `${label}.filename`), entry);
    });
  }
  else {
    for (const [name, entry] of Object.entries(asObject(raw, 'texture-atlas: frames')))
      push(name, entry);
  }
  return frames;
}

function readMeta(root: Record<string, unknown>): Record<string, unknown> {
  return root.meta === undefined ? {} : asObject(root.meta, 'texture-atlas: meta');
}

function readImagePath(meta: Record<string, unknown>): string {
  return meta.image === undefined ? '' : asString(meta.image, 'texture-atlas: meta.image');
}

function toFrameMap(frames: JsonFrame[]): Record<string, AtlasFrame> {
  // Null-prototype map, as in the XML parser: a frame named '__proto__' stays a plain key.
  const map: Record<string, AtlasFrame> = Object.create(null);
  for (const frame of frames)
    map[frame.name] = frame.rect;
  return map;
}

/**
 * Parses a TexturePacker JSON sprite-sheet export, in its hash form (`frames`
 * is an object keyed by name) or its array form (`frames` is a list of
 * `{ filename, … }`). An Aseprite export reads the same way; use
 * {@link parseAsepriteAtlas} to also get its animation tags.
 *
 * Rotated and trimmed frames are not supported and throw rather than draw
 * wrong; export with rotation and trimming off.
 *
 * @param source The JSON text, or the already-parsed object (what
 *   `jsonAsset` gives).
 * @returns The `meta.image` path and a frame-name → source-rect map.
 */
export function parseJsonAtlas(source: string | object): ParsedAtlas {
  const root = readRoot(source);
  return { frames: toFrameMap(readFrames(root)), imagePath: readImagePath(readMeta(root)) };
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/** Frame indexes a tag plays through once, in play order, for its `direction`. */
function tagSequence(from: number, to: number, direction: string, label: string): number[] {
  const forward: number[] = [];
  for (let i = from; i <= to; i++)
    forward.push(i);
  const reverse = [...forward].reverse();
  switch (direction) {
    case 'forward': return forward;
    case 'pingpong': return [...forward, ...reverse.slice(1, -1)];
    case 'pingpong_reverse': return [...reverse, ...forward.slice(1, -1)];
    case 'reverse': return reverse;
    default: throw new Error(`${label} has unknown direction '${direction}'`);
  }
}

function readRepeat(tag: Record<string, unknown>, label: string): number {
  // Newer Aseprite writes `repeat` as a string; absent or 0 means play forever.
  const raw = tag.repeat;
  if (raw === undefined)
    return 0;
  const repeat = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isInteger(repeat) || repeat < 0)
    throw new Error(`${label}.repeat must be a whole number >= 0, got '${String(raw)}'`);
  return repeat;
}

function readClips(meta: Record<string, unknown>, frames: JsonFrame[]): Record<string, SpriteClip> {
  const clips: Record<string, SpriteClip> = Object.create(null);
  if (meta.frameTags === undefined)
    return clips;
  asArray(meta.frameTags, 'texture-atlas: meta.frameTags').forEach((raw, index) => {
    const label = `texture-atlas: meta.frameTags[${index}]`;
    const tag = asObject(raw, label);
    const name = asString(tag.name, `${label}.name`);
    const from = asNumber(tag.from, `${label}.from`);
    const to = asNumber(tag.to, `${label}.to`);
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to >= frames.length)
      throw new Error(`${label} ('${name}') range ${from}..${to} does not fit the ${frames.length} frames`);
    if (name in clips)
      throw new Error(`texture-atlas: tag '${name}' appears twice`);

    const direction = tag.direction === undefined ? 'forward' : asString(tag.direction, `${label}.direction`);
    const pass = tagSequence(from, to, direction, label);
    const repeat = readRepeat(tag, label);
    const sequence = repeat === 0 ? pass : Array.from({ length: repeat * pass.length }, (_, i) => pass[i % pass.length]!);

    // A clip has one frame rate, Aseprite a time per frame: tick at the finest
    // step the durations share and hold each frame for its number of steps.
    const durations = sequence.map((i) => {
      const duration = frames[i]!.duration ?? DEFAULT_DURATION_MS;
      if (!Number.isInteger(duration) || duration < 1)
        throw new Error(`texture-atlas: frame '${frames[i]!.name}' duration must be a whole number of ms >= 1, got ${duration}`);
      return duration;
    });
    const step = durations.reduce(gcd);
    clips[name] = {
      fps: 1000 / step,
      frames: sequence.flatMap((frameIndex, i) => Array.from({ length: durations[i]! / step }, () => frames[frameIndex]!.name)),
      loop: repeat === 0,
    };
  });
  return clips;
}

/**
 * Parses an Aseprite sprite-sheet export (`aseprite -b --sheet … --data …
 * --format json-hash | json-array --list-tags`). Each frame tag becomes a
 * `SpriteClip` named after the tag, ready for `SpriteClipRegistry.register`.
 *
 * - Tag `direction` (`forward`, `reverse`, `pingpong`, `pingpong_reverse`) sets
 *   the order the frames play in.
 * - Frame times become the clip's `fps`: when frames differ, the clip ticks at
 *   the finest step they share and lists a longer frame several times.
 * - A tag with no `repeat` loops; a tag with `repeat: n` plays n times and
 *   latches on its last frame.
 *
 * Rotated and trimmed frames throw, as in {@link parseJsonAtlas}.
 *
 * @param source The JSON text, or the already-parsed object.
 */
export function parseAsepriteAtlas(source: string | object): ParsedAsepriteAtlas {
  const root = readRoot(source);
  const frames = readFrames(root);
  const meta = readMeta(root);
  return { clips: readClips(meta, frames), frames: toFrameMap(frames), imagePath: readImagePath(meta) };
}
